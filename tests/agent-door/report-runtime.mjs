import providerEdge from "./provider-edge.mjs";
import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { HOSTED_ORIGIN as origin, serveHosted } from "@runeditrun/rer/internal/cli/hosted-output.mjs";
import { accessToken, seconds, signJws } from "../../modules/agent-door/conformance/crypto.mjs";
import { createProtocol } from "../../modules/agent-door/conformance/protocol.mjs";
import { openPolicy } from "./open-policy.mjs";

// The same build behind an entry whose clock a test can move forward. D1 keeps wall time, which only trails.
// It runs from a copy beside the build: other fixtures load every module they find in dist/server.
async function movableBuild() {
  const directory = "dist/server-clock-" + randomUUID();
  await cp("dist/server", directory, { recursive: true });
  const config = JSON.parse(await readFile(directory + "/wrangler.json", "utf8"));
  const files = {
    "clock.mjs": `const Wall = Date;
let offset = 0;
const now = () => Wall.now() + offset;
globalThis.Date = new Proxy(Wall, {
  construct: (target, args, subclass) => Reflect.construct(target, args.length ? args : [now()], subclass),
  get: (target, key, receiver) => key === "now" ? now : Reflect.get(target, key, receiver),
});
export const move = value => { offset = value; };`,
    "clock-entry.mjs": `import { move } from "./clock.mjs";
import app from "./${config.main}";
export * from "./${config.main}";
export default { ...app, async fetch(request, env, context) {
  if (new URL(request.url).pathname !== "/__clock") return app.fetch(request, env, context);
  move((await request.json()).offset);
  return new Response(null, { status: 204 });
} };`,
    "wrangler.json": JSON.stringify({ ...config, main: "clock-entry.mjs" }),
  };
  for (const [file, text] of Object.entries(files)) await writeFile(`${directory}/${file}`, text);
  return { wrangler: directory + "/wrangler.json", remove: () => rm(directory, { recursive: true }) };
}

// One disposable built Worker for the signed agent and the native host. Keep all delivery work local.
export async function reportRuntime({ interceptMail, bindings = {}, outbound, movableClock = false } = {}) {
  const surface = JSON.parse(await readFile("agent-surface.json", "utf8"));
  const clock = movableClock ? await movableBuild() : null;
  let offset = 0;
  const now = () => Date.now() + offset;
  const email = surface.verification.owner.email, issuer = "https://synthetic-dial-issuer.invalid";
  const kid = randomUUID(), installationId = randomUUID(), business = "synthetic-dial-1";
  const { privateKey, publicKey } = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const calls = [], mail = randomUUID();
  const hosted = await serveHosted(process.cwd(), { fixturePreparation: true, ...(clock ? { wrangler: clock.wrangler } : {}), bindings: {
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
    // Move the Worker's clock and the issuer's together, and keep the owner signed in across the gap.
    const moveClock = async milliseconds => {
      offset = milliseconds;
      const moved = await request(origin + "/__clock", { method: "POST", body: JSON.stringify({ offset }) });
      assert.equal(moved.status, 204);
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
      scheduled: preparation.scheduled, restart: () => hosted.rebind([]), readDatabase: () => hosted.database("DB"),
      moveClock, now, revokeToken, context, close: async () => { await hosted.close(); await clock?.remove(); } };
  } catch (error) {
    await hosted.close();
    await clock?.remove();
    throw error;
  }
}
