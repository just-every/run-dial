import {contract} from "./contract.mjs";
import {runAxe} from "./booking-axe/run-axe.mjs";

// These clause points share the same ordered browser sweep and its per-screen assertions.
contract(["PUBLIC-001", "AVAIL-005", "BOOK-005", "BOOK-007", "BOOK-008", "BOOK-011", "HOME-001", "DOCS-001", "AUTH-001"], "public booking, operator and public-site accessibility sweep at desktop and mobile", t => runAxe(t));

contract("EVENT-010", "invitees choose a weekly alternate and cancel from the hydrated manage page", context =>
  runAxe(context, "tests/booking-axe/weekly-series.mjs"));
contract("FLOW-004", "the event editor saves the no-show setting and the emailed link opens the public picker", t => runAxe(t, "tests/booking-axe/no-show-rebooking.mjs"));
contract("LOCALE-001", "Spanish event default and invitee language/clock switches preserve offers and travel with delivered mail", t => runAxe(t, "tests/booking-axe/booking-locales.mjs"));

contract("TEAM-001", "an owner creates and publishes an independent host’s booking page from the operator UI", t => runAxe(t, "tests/booking-axe/calendar-free-hosts.mjs"));
