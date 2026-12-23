import test from "node:test";
import { wireJourney } from "./booking-wire/wire-journey.mjs";

test("EVENT-009/POLL-001 invitee guests receive invitations and changes without booking authority", t => wireJourney(t, "guests"));
test("host reschedule requests preserve stored answers and guests through released and held invitee picks", t => wireJourney(t, "reschedule-request-context"));
test("unanswered poll reminders follow explicit durable offsets and stop at every terminal transition", t => wireJourney(t, "poll-reminders"));
test("Spanish built-in confirmation preserves saved language, local times, authority and frozen retry content", t => wireJourney(t, "confirmation-locale"));
