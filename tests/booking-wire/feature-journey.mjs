import { requestOfferJourney } from "./request-offer-journey.mjs";
import { offerFollowUpJourney } from "./offer-follow-up-journey.mjs";
import { roundRobinJourney } from "./round-robin-journey.mjs";
import { calendarFreeHostsJourney } from "./calendar-free-hosts-journey.mjs";
import { confirmationLocaleJourney } from "./confirmation-locale-journey.mjs";
import { pollReminderJourney } from "./poll-reminder-journey.mjs";
import { webhookJourney } from "./webhook-journey.mjs";
import { analyticsJourney } from "./analytics-journey.mjs";
import { pollJourney } from "./poll-journey.mjs";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { evidencePath } from "../../scripts/evidence-path.mjs";
import { guestJourney } from "./guest-journey.mjs";
import { approvalJourney } from "./approval-journey.mjs";
import { approvalMeetJourney } from "./approval-meet-journey.mjs";
import { approvalAccessJourney } from "./approval-access-journey.mjs";
import { rescheduleRequestContextJourney } from "./reschedule-request-context-journey.mjs";

// Each feature gets a fresh production Worker and an independent registration; only providers are synthetic.
const origin = process.env.DIAL_REVIEW_ORIGIN, feature = process.argv[2], checks = [];
const journeys = { "round-robin": roundRobinJourney, "calendar-free-hosts": calendarFreeHostsJourney, "offer-follow-up": offerFollowUpJourney, "request-offer": requestOfferJourney, "confirmation-locale": confirmationLocaleJourney, "poll-reminders": pollReminderJourney, analytics: analyticsJourney, webhooks: webhookJourney, guests: guestJourney, approval: approvalJourney, "approval-meet": approvalMeetJourney, "approval-access": approvalAccessJourney, "reschedule-request-context": rescheduleRequestContextJourney };
assert.ok(Object.hasOwn(journeys, feature));
let cookie;
const phase=process.env.DIAL_POLL_PHASE;
const persisted=phase==="after-restart"?JSON.parse(await readFile(process.env.DIAL_POLL_RESTART_STATE,"utf8")):undefined;
async function call(path, body, expected = 200, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(origin + path, { method, headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: "manual" });
  const error = response.ok ? undefined : (await response.clone().json().catch(() => null))?.error?.code;
  assert.ok((Array.isArray(expected) ? expected : [expected]).includes(response.status), `${method} ${path.replace(/\/manage\/[^/?]+/gu, "/manage/[redacted]").replace(/([?&](?:link|nonce)=)[^&]+/gu, "$1[redacted]")}: ${response.status}${error ? ` (${error})` : ""}`);
  return response;
}
const data = async (...args) => (await call(...args)).json();
const state = () => data("/wire/state");
const deliver = async () => { await data("/__fixtures/deliver", {}); await data("/__fixtures/deliver", {}); };
if (persisted) cookie=persisted.cookie;
else {
const boot = await call("/auth/bootstrap", { token: "dial-test-only-setup-token-at-least-32", displayName: "Synthetic Dial Owner", returnTo: "/app" }, 303);
cookie = boot.headers.get("set-cookie").split(";")[0];
await data("/__fixtures/setup", {});
}
await data("/wire/control", { name: "google-conference", value: "success" });
const future = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const result=await journeys[feature]({ data, call, state, deliver, future, checks, phase, persisted });
if(feature==="poll-reminders"&&phase!=="after-restart")await writeFile(process.env.DIAL_POLL_RESTART_STATE,JSON.stringify({...result,cookie}),{mode:0o600});
if(feature==="guests")await pollJourney({data,call,state,deliver,future,checks});
await writeFile(evidencePath(`${feature}-wire.json`), JSON.stringify({ checks, scope: "Production routes and services on native local D1; calendar and mail synthetic at the HTTP edge" }, null, 2));
console.log(`${feature} public-door journey passed.`);
