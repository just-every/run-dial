import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { reportRuntime } from "./report-runtime.mjs";

// Other payment tests hand the services a transport of their own. This one leaves the built Worker with its global fetch.
contract(["PAY-001"], "the built Worker reaches Stripe itself, so an owner can connect the account that pays the business", async () => {
  const asked = [], random = () => randomUUID().replaceAll("-", "");
  const runtime = await reportRuntime({
    bindings: { STRIPE_SECRET_KEY: `sk_test_${random()}`, STRIPE_CONNECT_CLIENT_ID: `ca_${random()}`, STRIPE_WEBHOOK_SECRET: `whsec_${random()}` },
    outbound(request) {
      if (new URL(request.url).hostname !== "connect.stripe.com") return undefined;
      asked.push(new URL(request.url).pathname);
      return Promise.resolve(Response.json({ stripe_user_id: "acct_synthetic", livemode: false }));
    },
  });
  try {
    const status = async () => (await (await runtime.api("/api/app/payments/stripe")).json()).state;
    const told = async () => (await runtime.privateTool("dial.payments.settings_get", {}, "dial:read")).result.structuredContent.stripe;
    assert.equal(await status(), "disconnected");
    assert.deepEqual(await told(), { state: "disconnected", mode: null });
    const begun = await runtime.api("/api/app/payments/stripe/oauth/start", { redirect: "manual" });
    const state = new URL(begun.headers.get("location")).searchParams.get("state");
    const returned = await runtime.api(`/api/payments/stripe/oauth/callback?code=synthetic&state=${encodeURIComponent(state)}`, { redirect: "manual" });
    assert.equal(returned.status, 302);
    assert.deepEqual([asked, await status()], [["/oauth/token"], "connected"]);
    assert.deepEqual(await told(), { state: "connected", mode: "test" });
  } finally { await runtime.close(); }
});
