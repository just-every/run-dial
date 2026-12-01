import { contract } from "./contract.mjs";
import { runAxe } from "./booking-axe/run-axe.mjs";

contract(["TEAM-002", "AUTH-001"], "owners share a team page whose public document lists only its published, listed events", t =>
  runAxe(t, "scripts/verify-team-booking-pages.mjs"));
