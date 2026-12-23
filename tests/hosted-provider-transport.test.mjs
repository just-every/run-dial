import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { unstable_splitSqlQuery as splitSqlQuery } from "wrangler";

const require = createRequire(import.meta.resolve("wrangler"));
const { Miniflare, convertV4MiniflareOptions } = await import(pathToFileURL(require.resolve("miniflare")));

// Every other payment journey hands Dial its own transport. A hosted Dial has only the runtime's fetch.
test("a hosted Dial without an injected transport reaches Stripe when the host connects", async () => {
  const compiled = await build({ bundle: true, format: "esm", platform: "browser", external: ["node:*", "cloudflare:workers"], write: false, stdin: { resolveDir: new URL("../", import.meta.url).pathname, loader: "ts", contents: `
    import { createServices } from "./src/core/app/services";
    export default { async fetch(_request, env) {
      const { connection } = createServices(env.DB, env, undefined).payments, session = { sessionId: "session-1", id: "operator-1" };
      const state = new URL(await connection.begin(session)).searchParams.get("state");
      return Response.json([await connection.complete({ state, code: "consent-1", session }), await connection.status()]);
    } };` } });
  const calls = [];
  const runtime = new Miniflare(convertV4MiniflareOptions({ modules: true, script: compiled.outputFiles[0].text, compatibilityDate: "2026-09-08", compatibilityFlags: ["nodejs_compat"], d1Databases: ["DB"],
    bindings: { ENVIRONMENT: "production", APP_URL: "https://dial.example.com", SESSION_SECRET: "synthetic-session-secret-of-thirty-two-bytes", STRIPE_SECRET_KEY: "synthetic", STRIPE_CONNECT_CLIENT_ID: "synthetic", STRIPE_WEBHOOK_SECRET: "synthetic" },
    outboundService: async request => { calls.push(`${request.method} ${request.url}`); return Response.json({ stripe_user_id: "acct_synthetic", livemode: false }); } }));
  try {
    const db = await runtime.getD1Database("DB"), migration = await readFile(new URL("../migrations/core/0068_stripe_payments.sql", import.meta.url), "utf8");
    for (const sql of splitSqlQuery(migration).filter(sql => /CREATE TABLE (payment_connections|payment_oauth_states)/u.test(sql))) await db.prepare(sql).run();
    const [completed, status] = await (await runtime.dispatchFetch("https://dial.example.com/")).json();
    assert.deepEqual(calls, ["POST https://connect.stripe.com/oauth/token"]);
    assert.equal(completed.kind, "connected");
    assert.equal(status.accountId, "acct_synthetic");
  } finally { await runtime.dispose(); }
});
