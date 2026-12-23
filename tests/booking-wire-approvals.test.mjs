import test from "node:test";
import { wireJourney } from "./booking-wire/wire-journey.mjs";

test("EVENT-008/PAY-007 approval requests authorize shown terms and confirm only after host approval and signed capture", t => wireJourney(t, "approval"));
test("approval creates one Google Meet conference only after the owner decides and never on decline or expiry", t => wireJourney(t, "approval-meet"));
test("an approved request link stops opening the booking once its manage link is replaced or expires", t => wireJourney(t, "approval-access"));
