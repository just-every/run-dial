import assert from "node:assert/strict";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { askingPolicy, at, closures, dateOf, practiceOfTwo } from "./practice-of-two.mjs";
import { meetingBuild } from "./wrapped-build.mjs";

contract(["AVAIL-001", "AVAIL-011", "AGENT-001"], "two changes of one person's days off at the same moment never reopen a day that either of them closed", async () => {
  const r = await practiceOfTwo({ build: meetingBuild });
  try {
    await r.publish("joss", "visit-joss");
    await r.adopt(askingPolicy());
    const closed = async () => (await r.ok("availability.get_hours", { person: "joss" })).yours?.timeOff.map(range => range.startDate) ?? [];
    let day = 2;
    const next = () => dateOf(at(24 * day++));
    const saveDays = days => r.call("availability.save_closures", { person: "joss", ...closures(days) });
    /** Both agents read the same list, and each adds a day of its own. The one who comes second is refused, or waits for the owner. */
    for (let round = 0; round < 4; round++) {
      const before = await closed(), added = [next(), next()], answers = await Promise.all(added.map(date => saveDays([...before, date])));
      const saved = added.filter((_, index) => !errorCode(answers[index]) && answers[index].result.structuredContent), now = await closed();
      assert.ok(saved.length, JSON.stringify(answers.map(answer => answer.result)));
      for (const date of [...before, ...saved]) assert.ok(now.includes(date), `${date} was closed and is open again`);
    }

    const { yours } = await r.ok("availability.get_hours", { person: "joss" });
    const saveHours = days => r.call("availability.save_schedule", { id: yours.id, schedule: { name: "Joss's hours", windows: yours.windows, ...closures(days) } });
    for (const save of [saveDays, saveHours]) {
      const before = await closed(), theirs = next(), mine = next();
      // The other change lands after this one was judged and before it is written.
      await r.meanwhile("UPDATE availability_schedules SET time_off_json=?, updated_at=? WHERE id=?", JSON.stringify(closures([...before, theirs]).timeOff), new Date().toISOString(), yours.id);
      const answer = await save([...before, mine]);
      assert.ok((await closed()).includes(theirs), "the day the other one closed is still closed");
      assert.equal(errorCode(answer), "hours_changed", JSON.stringify(answer.result));
      assert.match(JSON.stringify(answer.result), /was not saved\. Theirs stands\..*Read dial\.availability\.get_hours again/);
      // On top of the list as it is now, the same change goes through at once.
      const again = await save([...await closed(), mine]);
      assert.ok(!errorCode(again) && again.result.structuredContent, JSON.stringify(again.result));
      assert.deepEqual(await closed(), [...before, theirs, mine]);
    }
  } finally { await r.close(); }
});

contract(["AVAIL-011", "TEAM-001", "AGENT-001"], "saving an added person's hours names their own visits on the closed days, and nobody else's", async () => {
  const r = await practiceOfTwo();
  try {
    const [pat, joss] = [await r.publish("pat", "visit"), await r.publish("joss", "visit-joss")];
    const start = at(50), other = at(98);
    await r.ok("bookings.create", r.booking("Ada", start, pat));
    await r.ok("bookings.create", r.booking("Una", other, pat));
    const bea = await r.ok("bookings.create", r.booking("Bea", start, joss));
    // Joss's event keeps hours of its own, so no event uses the hours that are saved here.
    const usual = await r.ok("availability.save_closures", { person: "joss", ...closures([]) });
    const save = days => r.ok("availability.save_schedule", { id: usual.id, schedule: { name: usual.name, windows: usual.windows, ...closures(days) } });
    assert.deepEqual((await save([dateOf(other)])).visitsInClosedTime, []);
    assert.deepEqual((await save([dateOf(start), dateOf(other)])).visitsInClosedTime.map(visit => visit.id), [bea.id]);
  } finally { await r.close(); }
});
