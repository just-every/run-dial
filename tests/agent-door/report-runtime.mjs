import providerEdge from "./provider-edge.mjs";
import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { HOSTED_ORIGIN as origin, serveHosted } from "@runeditrun/rer/internal/cli/hosted-output.mjs";
import { accessToken, autonomousPolicy, seconds, signJws } from "../../modules/agent-door/conformance/crypto.mjs";
import { createProtocol } from "../../modules/agent-door/conformance/protocol.mjs";

// One disposable built Worker for the signed agent and the native host. Keep all delivery work local.
export async function reportRuntime({ interceptMail, bindings = {}, outbound } = {}) {
  const surface = JSON.parse(await readFile("agent-surface.json", "utf8"));
  const email = surface.verification.owner.email, issuer = "https://synthetic-dial-issuer.invalid";
  const kid = randomUUID(), installationId = randomUUID(), business = "synthetic-dial-1";
  const { privateKey, publicKey } = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const calls = [], mail = randomUUID();
  const hosted = await serveHosted(process.cwd(), { fixturePreparation: true, bindings: {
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
      const iat = seconds();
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
    await context.adopt(autonomousPolicy());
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
      revoke: () => context.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [context.consent] } }),
      consentAgain: () => { context.consent = randomUUID(); },
      scheduled: preparation.scheduled, restart: () => hosted.rebind([]), readDatabase: () => hosted.database("DB"), close: hosted.close };
  } catch (error) {
    await hosted.close();
    throw error;
  }
}
