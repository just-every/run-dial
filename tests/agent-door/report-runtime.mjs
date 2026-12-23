import providerEdge from "./provider-edge.mjs";
import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { HOSTED_ORIGIN as origin, serveHosted } from "@runeditrun/rer/internal/cli/hosted-output.mjs";
import { accessToken, seconds, signJws } from "../../modules/agent-door/conformance/crypto.mjs";
import { createProtocol } from "../../modules/agent-door/conformance/protocol.mjs";
import { openPolicy } from "./open-policy.mjs";
import { movableBuild } from "./wrapped-build.mjs";

// One disposable built Worker for the signed agent and the native host. Keep all delivery work local.
// `build` makes the copy to serve instead: see wrapped-build.mjs.
export async function reportRuntime({ interceptMail, bindings = {}, outbound, movableClock = false, build = movableClock ? movableBuild : undefined } = {}) {
  const surface = JSON.parse(await readFile("agent-surface.json", "utf8"));
  const wrapped = await build?.();
  let offset = 0;
  const now = () => Date.now() + offset;
  const email = surface.verification.owner.email, issuer = "https://synthetic-dial-issuer.invalid";
  const kid = randomUUID(), installationId = randomUUID(), business = "synthetic-dial-1";
  const { privateKey, publicKey } = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const calls = [], mail = randomUUID();
  const hosted = await serveHosted(process.cwd(), { fixturePreparation: true, ...(wrapped ? { wrangler: wrapped.wrangler } : {}), bindings: {
    MAIL_PROVIDER: "sendgrid", MAIL_FROM: "noreply@dial.test", MAIL_API_KEY: mail,
    OWNER_EMAIL: email, SETUP_TOKEN: randomUUID(), RER_OWNER_CLAIM_ISSUER: issuer,
    RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_APP_ORIGIN: origin,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: { ...await webcrypto.subtle.exportKey("jwk", publicKey), kid, alg: "ES256", use: "sig" } }),
    ...bindings,
  }, outboundService: request => {
    const answer = outbound?.(request);
    if (answer) return answer;
    if (interceptMail && request.method === "POST" && request.url === "https://api.sendgrid.com/v3/mail/send") {
      return interceptMail(request.clone()).then(() => providerEdge.fetch(request, { fixture: { accessToken: mail } }));
    }
    if (request.method !== "GET" || new URL(request.url).origin !== "https://api.sendgrid.com") {
      calls.push("unexpected");
      throw new Error("Unexpected provider request");
    }
    return providerEdge.fetch(request, { fixture: { accessToken: mail } });
  } });
  try {
    const request = (url, init = {}) => {
      assert.equal(new URL(url).origin, origin);
      return hosted.fetch(url.slice(origin.length + 1), { ...init, headers: Object.fromEntries(new Headers(init.headers)) });
    };
    const headers = { Origin: origin, "Content-Type": "application/json" };
    const sign = (type, claims) => {
      const iat = seconds(now);
      return signJws(privateKey, kid, type, { v: 1, iss: issuer, aud: origin, email, jti: randomUUID(), iat, exp: iat + 300, ...claims });
    };
    const token = await sign("rer-owner-claim+jwt", { installationId });
    const owner = await request(origin + "/auth/owner-claim", { method: "POST", headers, body: JSON.stringify({ token, displayName: "Synthetic host", returnTo: "/app" }) });
    assert.equal(owner.status, 303);
    const cookie = owner.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
    await hosted.rebind(["SETUP_TOKEN"]);
    const preparation = await hosted.preparation();
    preparation.queues.hold();
    const db = await preparation.database("DB");
    const sub = await db.prepare("SELECT operator_id FROM operator_setup_identity WHERE singleton_key='default'").first("operator_id");
    const settings = await sign("rer-business-settings+jwt", { sub: installationId, business, owner_id: sub, rev: 1, values: {}, logo: null, team: null });
    const paired = await request(origin + "/api/rer/business-settings", { method: "POST", headers, body: JSON.stringify({ settings }) });
    assert.equal(paired.status, 200);
    const context = createProtocol({ fetch: request, origin, surface, signer: { issuer, installationId, kid, privateKey },
      person: { email, cookie, sub }, business, consent: randomUUID(), agentId: "synthetic-dial-2", seq: 0, revision: 0, points: [] });
    context.now = now;
    await context.adopt(openPolicy());
    /** Tells the wrapped build something the product has no word for. */
    const tellBuild = async (path, body) => assert.equal((await request(origin + path, { method: "POST", body: JSON.stringify(body) })).status, 204);
    // Move the Worker's clock and the issuer's together, and keep the owner signed in across the gap.
    const moveClock = async milliseconds => {
      offset = milliseconds;
      await tellBuild("/__clock", { offset });
      await db.prepare("UPDATE oa_sessions SET expires_at=?").bind(now() + 86400000).run();
    };
    const revokeToken = async (jti, exp) => {
      const iat = seconds(now);
      // The command is closed: exactly these eight claims.
      const revocation = await signJws(privateKey, kid, "rer-agent-access-revocation+jwt",
        { iss: issuer, aud: origin, installation_id: installationId, business, token_id: jti, token_exp: exp, iat, exp: iat + 200 });
      return (await request(origin + "/api/rer/agent-access/revoke", { method: "POST", headers, body: JSON.stringify({ revocation }) })).status;
    };
    const tool = async (name, args, scope = "dial:read", requestState) => context.tool(name, args, { requestState, token: await accessToken(context, { scope }) });
    const stop = async () => {
      const settings = await sign("rer-business-settings+jwt", { sub: installationId, business, owner_id: sub,
        rev: 2, values: {}, logo: null, team: null, detached: true });
      const response = await request(origin + "/api/rer/business-settings", { method: "POST", headers, body: JSON.stringify({ settings }) });
      assert.equal(response.status, 200);
    };
    const privateTool = async (name, args, scope, options = {}) => context.tool(name, args, {
      track: false, requestState: options.requestState, token: await accessToken(context, { scope, ...options.claims }),
    });
    return { privateTool, release: preparation.queues.release, api: context.personRequest, db, calls, request, origin, cookie, email, tool, stop,
      adopt: context.adopt, decide: context.decideApproval, mcp: context.mcp,
      revoke: () => context.adopt(openPolicy(), { revoked: { agents: [], consents: [context.consent] } }),
      consentAgain: () => { context.consent = randomUUID(); },
      scheduled: preparation.scheduled, restart: (without = []) => hosted.rebind(without), readDatabase: () => hosted.database("DB"),
      moveClock, meanwhile: (sql, ...values) => tellBuild("/__meanwhile", { sql, values }), now, revokeToken, context,
      close: async () => { await hosted.close(); await wrapped?.remove(); } };
  } catch (error) {
    await hosted.close();
    await wrapped?.remove();
    throw error;
  }
}
