import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { sourceCalendar } from "./move-in-fixture.mjs";
import { eventInput } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const weekdays = Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 }));
const person = (handle, name) => ({ handle, name, timezone: "UTC", title: "Physiotherapist", biography: "Recovery.", focusAreas: [], socialProof: [] });

contract(["DATA-002", "TEAM-001", "TEAM-003"], "erasing a customer removes who their bookings were with: an added person's, one from the shared page and one moved in", async () => {
  const r = await reportRuntime({ async interceptMail() {} });
  r.release();
  const call = (tool, args = {}, scope = "dial:write") => r.privateTool(`dial.${tool}`, args, scope);
  const ok = async (tool, args, scope) => { const answer = await call(tool, args, scope); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args, scope) => ok(tool, { ...args, idempotency_key: randomUUID() }, scope);
  let visitors = 0;
  const visit = async (path, body) => {
    const response = await r.request(`${r.origin}/api/public/${path}`, { method: "POST", body: JSON.stringify(body),
      headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": `192.0.2.${++visitors}` } });
    const answer = await response.json();
    assert.ok(response.ok, JSON.stringify(answer));
    return answer;
  };
  const book = async (page, email, startAt) => {
    const choice = { startAt, inviteeTimezone: "UTC" }, { nonce } = await visit(`book/${page}/selection`, choice);
    return visit(`book/${page}/confirm`, { ...choice, nonce, name: "Cleo Vance", email, answers: {} });
  };
  const owner = async (path, body, method = body === undefined ? "GET" : "POST") => {
    const response = await r.request(`${r.origin}${path}`, { method, headers: { Origin: r.origin, Cookie: r.cookie, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const answer = response.status === 204 ? null : await response.json();
    assert.ok(response.ok, `${method} ${path} ${response.status} ${JSON.stringify(answer)}`);
    return answer;
  };
  const whose = async () => (await r.db.prepare("SELECT b.invitee_email AS email,p.host_id AS host FROM bookings b LEFT JOIN booking_people p ON p.booking_id=b.id ORDER BY b.invitee_email,b.id").all()).results;
  const links = async () => (await r.db.prepare("SELECT count(*) AS n FROM booking_people").first()).n;
  try {
    await write("profile.save", person("rosa", "Rosa Lind"));
    const tomas = await write("people.add", person("tomas", "Tomas Okoro"));
    const visitOf = {};
    for (const who of ["rosa", "tomas"]) {
      const { id } = await write("event.create", { ...eventInput(`visit-${who}`), availability: undefined, hours: { uses: "yours" }, person: who });
      const [hours] = await ok("availability.list_schedules", { person: who }, "dial:read");
      await write("availability.save_schedule", { id: hours.id, schedule: { name: hours.name, windows: weekdays, blockUsHolidays: false, reopenedHolidays: [], timeOff: [] } });
      visitOf[who] = id;
    }
    await write("delivery.check", {});
    for (const id of Object.values(visitOf)) await write("event.publish", { id });
    await write("shared_pages.save", { handle: "clinic", slug: "visit", name: "Harbor Clinic", title: "Clinic visit", description: "See whoever is free first.", eventTypeIds: Object.values(visitOf) });

    const day = new Date(Date.now() + 8 * 86_400_000).toISOString().slice(0, 10), at = hour => `${day}T${String(hour).padStart(2, "0")}:00:00.000Z`;
    const email = "erase-cleo@example.invalid", kept = "keep-dov@example.invalid";
    // Rosa has a booking ahead and Tomas has none, so the shared page gives Tomas the next one.
    await book("rosa/visit-rosa", kept, at(9));
    await book("clinic/visit", email, at(10));
    await book("tomas/visit-tomas", email, at(11));
    await book("tomas/visit-tomas", kept, at(12));
    await book("tomas/visit-tomas", "single-eve@example.invalid", at(13));
    // A booking moved in from the old scheduler is the first person's and names nobody else.
    const { booking, files } = sourceCalendar();
    const saved = await write("move_in.prepare", { files: files([{ ...booking(1, 0), email }]), person: "rosa" }, "dial:move-in");
    let step;
    for (let n = 0; n < 20 && step?.state !== "completed"; n++) step = await write("move_in.apply", { jobId: saved.jobId, fingerprint: saved.fingerprint }, "dial:move-in");
    assert.equal(step.state, "completed");

    const before = await whose();
    assert.deepEqual(before.filter(row => row.email === email).map(row => row.host).sort(), [tomas.id, tomas.id, null].sort(), "shared and own page are Tomas's, the moved-in one the first person's");
    assert.equal(await links(), 4);

    // One booking erased on its own, with what she paid at the desk.
    const single = await r.db.prepare("SELECT id FROM bookings WHERE invitee_email='single-eve@example.invalid'").first();
    const { deskMoney } = await write("desk_money.record", { id: single.id, amount: "18.00", currency: "USD", paidOn: "2026-01-05", method: "cash" }, "dial:desk-money");
    await owner(`/api/app/bookings/${single.id}`, undefined, "DELETE");
    assert.equal(await links(), 3);
    assert.equal((await r.db.prepare("SELECT count(*) AS n FROM booking_desk_money").first()).n, 0);
    assert.deepEqual((await r.db.prepare("SELECT action,actor_id AS owner,amount_cents AS cents,processor_ref AS provider FROM anonymized_audit WHERE entity_kind='desk_money'").all()).results,
      [{ action: "cash:USD", owner: deskMoney.recordedBy.operatorId, cents: 1800, provider: null }]);

    // Then everything about one customer.
    const preview = await owner("/api/app/privacy/preview", { email });
    assert.equal(preview.bookings, 3);
    await owner("/api/app/privacy/erase", { email, confirmation: preview.confirmation, expiresAt: preview.expiresAt });

    assert.deepEqual((await whose()).map(row => [row.email, row.host]), [[kept, null], [kept, tomas.id]], "Dov's two bookings, in the order made");
    assert.equal(await links(), 1, "only the other customer's booking with Tomas still names him");
    assert.equal((await r.db.prepare("SELECT count(*) AS n FROM booking_people WHERE booking_id NOT IN (SELECT id FROM bookings)").first()).n, 0);
    const reasons = (await r.db.prepare("SELECT count(*) AS n FROM booking_history WHERE reason LIKE 'Clinic visit:%'").first()).n;
    assert.equal(reasons, 0, "why the shared page chose a person goes with the booking");
    const tables = (await r.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all()).results;
    for (const { name } of tables) {
      if (["person_erasure_locks", "person_erasure_receipts", "processor_erasure_requests"].includes(name)) continue;
      assert.ok(!JSON.stringify((await r.db.prepare(`SELECT * FROM "${name}"`).all()).results).includes(email), `${name} still holds the address`);
    }
  } finally { await r.close(); }
});
