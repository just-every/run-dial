import test from "node:test";
import { wireJourney } from "./booking-wire/wire-journey.mjs";

test("Native Google and Microsoft calendar lifecycles and Base SendGrid outbox preserve request-only scheduling", async t => { await wireJourney(t); await wireJourney(t, "microsoft"); });
test("saved calendar correspondence follows reschedules and the invitation-link toggle on Google and Microsoft", async t => {
  await wireJourney(t, "calendar-correspondence-google");
  await wireJourney(t, "calendar-correspondence-microsoft");
});
