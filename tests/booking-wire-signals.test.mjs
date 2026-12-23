import test from "node:test";
import { runAxe } from "./booking-axe/run-axe.mjs";
import { wireJourney } from "./booking-wire/wire-journey.mjs";

test("signed webhooks deliver native facts once, retry for 24 hours and stop after deletion or erasure", t => wireJourney(t, "webhooks"));
test("configured booking analytics uploads click-only conversions once and honors revoked or erased authority", t => wireJourney(t, "analytics"));
test("booking analytics emits configured events once and stays silent without tags at desktop and mobile", t => runAxe(t, "tests/booking-axe/analytics.mjs"));
test("Google owned outage duplicates recover only for a current authorized booking and verified provider pair", t => wireJourney(t, "google-duplicate-recovery"));
