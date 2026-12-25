import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { sqliteBinding } from "../archive/fixture.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const hour = 3_600_000, zone = "Europe/Berlin";
const list = value => JSON.parse(value);

/** The synthetic Stripe of the payment tests, in a store of its own beside the built Worker. */
async function stripeEdge() {
  const { outputFiles } = await build({ stdin: { contents: "export { payStripeInvoice, payStripeSession, stripeHosts, stripeTransport } from './tests/booking-wire/stripe-wire.ts';", resolveDir: process.cwd() },
    bundle: true, write: false, platform: "node", format: "esm", external: ["cloudflare:workers"] });
  const wire = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
  const store = new DatabaseSync(":memory:"), db = sqliteBinding(store), send = wire.stripeTransport(db);
  return {
    takes: request => wire.stripeHosts.includes(new URL(request.url).hostname),
    answer: async request => send(request.url, { method: request.method, headers: request.headers, body: await request.text() }),
    pay: id => wire.payStripeSession(db, id),
    payInvoice: id => wire.payStripeInvoice(db, id),
    /** A fault at Stripe's edge that stays until it is switched off. */
    fault: (name, on) => store.prepare("INSERT OR REPLACE INTO wire_controls(name,value) VALUES(?,?)").run(name, Number(on)),
    invoiceOf: booking => store.prepare("SELECT payload FROM wire_stripe_objects WHERE type='invoices'").all().map(row => list(row.payload)).filter(row => row.metadata.dial_booking_id === booking),
    /** Stripe's own record of what it kept from a payment. */
    fee: (intent, fee, currency) => store.prepare("INSERT INTO wire_stripe_objects(id,type,payload) VALUES(?1,'balance_transactions',?2)")
      .run(`txn_${intent}`, JSON.stringify({ id: `txn_${intent}`, object: "balance_transaction", currency, fee, source: { id: `ch_${intent}`, payment_intent: intent } })),
    calls: path => store.prepare("SELECT url, method, body FROM wire_calls").all().filter(call => call.method === "POST" && new URL(call.url).pathname === path).map(call => list(call.body)),
    close: () => store.close(),
  };
}

/** One business on the built Worker: its agent at the signed door, its owner signed in, its clients on the public pages,
 * and Stripe answering at the network edge. */
export async function moneyRuntime() {
  const stripe = await stripeEdge(), mails = [], signing = "whsec_" + "synthetic";
  const r = await reportRuntime({ bindings: { STRIPE_SECRET_KEY: "sk_test_" + "wire", STRIPE_CONNECT_CLIENT_ID: "ca_wire", STRIPE_WEBHOOK_SECRET: signing },
    async interceptMail(request) { mails.push(await request.json()); }, outbound: request => stripe.takes(request) ? stripe.answer(request) : undefined });
  r.release();
  const read = async (response, what, expected) => { const text = await response.text(); assert.ok([expected].flat().includes(response.status), `${what} ${response.status} ${text}`); return text ? JSON.parse(text) : undefined; };
  const agent = async (name, args = {}, scope = "write") => {
    const answer = await r.privateTool(`dial.${name}`, scope === "read" ? args : { ...args, idempotency_key: randomUUID() }, `dial:${scope}`);
    assert.ok(answer.result?.structuredContent && !errorCode(answer), `${name} ${JSON.stringify(answer.result ?? answer)}`);
    return answer.result.structuredContent;
  };
  const owner = async (path, body, method = body === undefined ? "GET" : "POST", expected = [200, 201]) =>
    read(await r.api(path, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), path, expected);
  const client = async (path, body, expected = [200, 201, 202]) =>
    read(await r.request(r.origin + path, { method: body === undefined ? "GET" : "POST", headers: { Origin: r.origin, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), path, expected);
  /** Stripe's signed event, which alone confirms anything. */
  const stripeSays = async (type, object) => {
    const payload = JSON.stringify({ id: `evt_${randomUUID()}`, object: "event", type, account: "acct_wirehost", livemode: false, created: Math.floor(r.now() / 1000), data: { object } });
    const at = Math.floor(r.now() / 1000), v1 = createHmac("sha256", signing).update(`${at}.${payload}`).digest("hex");
    await read(await r.request(`${r.origin}/api/webhooks/stripe`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": `t=${at},v1=${v1}` }, body: payload }), type, 200);
  };
  const sessionOf = url => new URL(url).pathname.split("/").at(-1);
  const settle = async url => { const paid = await stripe.pay(sessionOf(url)); await stripeSays("checkout.session.completed", paid); return paid; };
  const close = async () => { await r.close(); stripe.close(); };
  return { ...r, agent, owner, client, stripe, stripeSays, sessionOf, settle, mails, close };
}

export async function connectStripe({ api }) {
  const begun = await api("/api/app/payments/stripe/oauth/start", { redirect: "manual" });
  const state = new URL(begun.headers.get("location")).searchParams.get("state");
  assert.equal((await api(`/api/payments/stripe/oauth/callback?code=wire-stripe-consent&state=${encodeURIComponent(state)}`, { redirect: "manual" })).status, 302);
}

/** The agent sets up a cut at 60.00 and a colour at 120.00 with a deposit of 30.00 and its fees. */
export async function twoServices({ agent }) {
  await agent("profile.save", { ...profile, handle: "salon", name: "Mia Krause", title: "Hairdresser", timezone: zone });
  const make = async (slug, title, amountCents, terms) => {
    const { id } = await agent("event.create", { ...eventInput(slug), title, durationMinutes: 60, slotIncrementMinutes: 60 });
    await agent("event.replace_availability", { id, windows: eventInput().availability });
    await agent("payments.price_set", { id, price: { amountCents, durationPrices: [] } });
    if (terms) await agent("payments.terms_set", { id, terms });
    await agent("event.publish", { id });
    return { id, slug };
  };
  return { cut: await make("cut", "Cut", 6000),
    colour: await make("colour", "Colour", 12000, { deposit: { kind: "fixed", amountCents: 3000 }, balanceDueHours: 24, freeWindowHours: 24, lateCancelFeeCents: 2000, noShowFeeCents: 4000 }) };
}

/** The client's own steps up to Stripe's page: pick a time, read what is due, agree, continue. */
export async function hold({ client, now }, slug, name, page = "salon") {
  const book = `/api/public/book/${page}/${slug}`, email = `${name.toLowerCase()}@example.invalid`;
  const week = new Date(now() + 10 * 24 * hour).toISOString().slice(0, 10);
  const { startAt } = (await client(`${book}/availability?week=${week}&durationMinutes=60`)).slots[0], when = { startAt, inviteeTimezone: zone };
  const { nonce } = await client(`${book}/selection`, { ...when, durationMinutes: 60 });
  const shown = (await client(`${book}/selection?${new URLSearchParams({ nonce, ...when })}`)).payment;
  const { payment } = await client(`${book}/confirm`, { nonce, ...when, durationMinutes: 60, name, email, answers: {}, shownCurrency: shown.currency, ...(shown.consent ? { cardConsent: { accepted: true, version: shown.consent.version } } : {}) });
  return { name, email, startAt, shown, checkoutUrl: payment.checkoutUrl, returnToken: new URL(payment.returnUrl).searchParams.get("return") };
}

/** The client pays on Stripe's page and Stripe says so; answers the booking as the client's link and the owner see it. */
export async function pay(r, held) {
  await r.settle(held.checkoutUrl);
  const returned = await r.client(`/api/public/payments/${held.returnToken}`);
  assert.equal(returned.state, "confirmed");
  const manage = new URL(returned.manageUrl).pathname.split("/").at(-1);
  const { id } = await r.db.prepare("SELECT id FROM bookings WHERE invitee_email=?").bind(held.email).first();
  return { ...held, id, manage, seen: () => r.client(`/api/public/manage/${manage}`), money: async () => (await r.owner(`/api/app/bookings/${id}/money`)).money };
}

/** Only a visit that has ended can be marked, and the database keeps real time, so the synthetic visit is made older. */
export async function age({ db }, id) {
  const aged = ["start_at", "end_at", "occupied_start_at", "occupied_end_at"].map(column => `${column}=strftime('%Y-%m-%dT%H:%M:%fZ',${column},'-30 days')`);
  await db.prepare(`UPDATE booking_occurrences SET ${aged.join(",")},host_date=date(host_date,'-30 days') WHERE booking_id=?`).bind(id).run();
}

/** Every mail body sent to one address, as plain text. */
export const mailsTo = ({ mails }, email) => mails.filter(mail => mail.personalizations[0].to[0].email === email)
  .map(mail => `${mail.subject}\n${mail.content.find(part => part.type === "text/plain").value}`);

/** The money tile of the owner's report over the whole time of the run. */
export async function reported({ owner, now }) {
  const day = offset => new Date(now() + offset * 24 * hour).toISOString().slice(0, 10);
  const { tiles } = await owner(`/api/app/reports/scheduling?${new URLSearchParams({ fromDate: day(-60), throughDate: day(1) })}`);
  return tiles.find(tile => tile.key === "revenue").figures;
}
