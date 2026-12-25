import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { eventInput } from "./native-owner.mjs";
import { sourceCalendar } from "./move-in-fixture.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const surface = JSON.parse(readFileSync(new URL("../../agent-surface.json", import.meta.url), "utf8"));
const person = (handle, name) => ({ handle, name, timezone: "Europe/London", title: "Physiotherapist", biography: "Recovery.", focusAreas: [], socialProof: [] });
const closures = { blockUsHolidays: false, reopenedHolidays: [], timeOff: [] };

// Every tool that takes `person`, with otherwise complete arguments.
const personal = () => ({
  "profile.get": {}, "profile.save": person("rosa", "Rosa Lind"), "people.remove": null,
  "availability.get_hours": {}, "availability.list_schedules": {}, "availability.get_limits": { scope: "host" },
  "availability.save_limits": { scope: "host", limits: { dayCount: null, weekCount: null, monthCount: null, dayMinutes: null, weekMinutes: null, monthMinutes: null, inviteeGapMinutes: 0 } }, "availability.save_closures": closures,
  "availability.create_schedule": { name: "Mornings", windows: [{ weekday: 1, startMinute: 540, endMinute: 720 }], ...closures },
  "event.list": {}, "event.create": eventInput("nobody-named"),
  "bookings.list": {}, "bookings.outcomes": { installationId: "synthetic-crm", opportunityId: "synthetic-deal" },"bookings.changes": { after: "2026-01-01T00:00:00.000Z" }, "bookings.approvals_list": {},
  "booking_links.list": {}, "booking_links.events": {}, "polls.list": {}, "requests.list": {},
  "reports.scheduling": {}, "reports.drill_through": { fromDate: "2026-01-01", throughDate: "2026-01-07", tile: "created" },
  "move_in.preview": { files: sourceCalendar().files([]) }, "move_in.compare": {}, "move_in.prepare": { files: sourceCalendar().files([]) },
});

// Every other tool names a record that has one owner, or concerns the whole Dial and reads or changes nobody's calendar.
const keyed = `availability.capacity availability.choose_event_hours availability.diagnose availability.get_schedule availability.save_schedule availability.slots
  booking_links.grants booking_links.handoff booking_links.offer booking_links.offer_times booking_links.outcome booking_links.revoke
  bookings.attendance bookings.calendar_deletion_status bookings.cancel bookings.create bookings.link_opportunity bookings.read bookings.reschedule bookings.rest_reminders desk_money.record desk_money.take_back
  event.delete event.delete_date_override event.disable event.duplicate event.get event.get_approval event.get_correspondence event.get_guests event.get_policy
  event.list_date_overrides event.open_requests event.preview event.publish event.readiness event.replace_availability event.save_approval
  event.save_correspondence event.save_date_override event.save_guests event.save_policy event.set_alternative_requests event.update event.update_details
  move_in.apply move_in.settle move_in.undo payments.booking_money payments.price_get payments.price_set payments.terms_get payments.terms_set
  polls.close polls.grants polls.read polls.set_tally requests.read delivery.list`.split(/\s+/);
const wholeDial = `accounting.csv accounting.reconciliation accounting.status bookings.to_bill calendar.disconnect calendar.grants calendar.health calendar.list calendar.select calendar.setup
  clients.add_field clients.add_note clients.history clients.list clients.merge clients.reminders clients.set_email clients.stop custom_fields.create custom_fields.list custom_fields.read custom_fields.remove custom_fields.set
  desk_money.list delivery.check delivery.health delivery.preferences_read delivery.preferences_update entitlements.list entitlements.product_define entitlements.products events.list
  move_in.status notices.status outside.list payments.settings_get payments.settings_set people.add people.list shared_pages.list shared_pages.remove shared_pages.save
  site_look.apply site_look.change site_look.clear site_look.read stops.read stops.take`.split(/\s+/);

contract(["TEAM-001", "AGENT-001"], "with two people, every tool that means a person refuses a call that names none", async () => {
  const r = await reportRuntime({ async interceptMail() {} });
  r.release();
  try {
    const scope = [...new Set(surface.tools.map(tool => tool.scope))].join(" ");
    const call = (tool, args) => r.privateTool(`dial.${tool}`, args, scope);
    const write = async (tool, args) => { const answer = await call(tool, { ...args, idempotency_key: randomUUID() }); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result)}`); };
    await write("profile.save", person("rosa", "Rosa Lind"));
    await write("people.add", person("tomas", "Tomas Okoro"));

    const calls = personal();
    const offered = (await r.mcp("tools/list")).result.tools;
    assert.equal(offered.length, surface.tools.length);
    for (const tool of offered) assert.equal(Boolean(tool.inputSchema.properties?.person), tool.name.slice(5) in calls, `${tool.name} is classified`);
    assert.deepEqual(surface.tools.map(tool => tool.name.slice(5)).sort(), [...Object.keys(calls), ...keyed, ...wholeDial].sort(), "a new tool says here whose it is");

    for (const [tool, args] of Object.entries(calls)) {
      if (args === null) continue;
      const read = surface.tools.find(item => item.name === `dial.${tool}`).readOnly;
      const answer = await call(tool, read ? args : { ...args, idempotency_key: randomUUID() });
      assert.equal(errorCode(answer), "person_required", `${tool} ${JSON.stringify(answer.result ?? answer.error)}`);
    }
    // Removal cannot even be written without saying who.
    assert.ok(errorCode(await call("people.remove", { idempotency_key: randomUUID() })) !== undefined);
  } finally { await r.close(); }
});
