import assert from 'node:assert/strict';
import { capture } from '../move-in/clinic/company.mjs';

const text = files => files.map(({ name, bytes }) => ({ name, text: bytes.toString('utf8') }));
/** One invented calendar at its old scheduler, on dates that stay ahead of the clock. */
export function sourceCalendar(round = 0, now = Date.now()) {
  const day = offset => new Date(now + (100 + round * 7 + offset) * 86400000).toISOString().slice(0, 10);
  const booking = (n, offset, extra = {}) => ({ ref: `soren-round${round}-${n}`, host: 'soren', type: 'posture', name: `Synthetic Visitor ${n}`, email: `visitor-${round}-${n}@example.invalid`,
    day: day(offset), time: '10:00', zone: 'Europe/London', ...extra });
  return { booking, files: list => text(capture('soren', list, { capturedAt: new Date().toISOString() })) };
}
/** The owner's part before the agent starts: one move applied, and a newer capture that cancels its booking. */
export async function movedInByOwner(send, round) {
  const { booking, files } = sourceCalendar(round), first = booking(1, 0), cancelled = { ...first, cancelled: true };
  const upload = async (action, saved, options) => {
    const form = new FormData();
    form.set('options', JSON.stringify({ choices: {}, asOf: options.asOf, ...options }));
    for (const file of saved) form.append('files', new File([file.text], file.name, { type: 'application/json' }));
    return send(`/api/app/move-in/${action}`, form);
  };
  for (const list of [[first], [cancelled]]) {
    const saved = files(list), asOf = new Date().toISOString();
    const { report, uploadIdentity } = await upload('preview', saved, { asOf });
    let { job } = await upload('apply', saved, { asOf, uploadIdentity, fingerprint: report.fingerprint, acknowledged: true });
    for (let step = 0; job.state !== 'completed'; step++) {
      assert.ok(step < 30, 'the fixture move finishes');
      ({ job } = await send(`/api/app/move-in/jobs/${job.id}/resume`));
    }
  }
  return { files: files([cancelled, booking(2, 1)]) };
}
