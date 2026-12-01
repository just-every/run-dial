import { runAxe } from "./booking-axe/run-axe.mjs";
import { contract } from "./contract.mjs";

contract("TEAM-004", "owners and admins open counted bookings and reset the balancing window through the fairness report", t => runAxe(t, "tests/round-robin/browser.mjs", { port: 15794, inspectorPort: 15795 }));
