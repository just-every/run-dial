import assert from 'node:assert/strict';
import { createArchive, restoreArchive } from './artifact.mjs';
import { testPlatform } from './fixture.mjs';
import { schemaModel } from '../../scripts/archive/schema.mjs';

export async function collectiveRoundtrip(runtime) {
  const target = await schemaModel();
  try {
    const archive = await createArchive({ binding: runtime.db, objects: new Map() });
    await restoreArchive(testPlatform(target.db), archive);
    for (const table of ['collective_hosts', 'collective_events', 'collective_booking_hosts']) {
      const before = (await runtime.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).results;
      const after = target.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all().map(row => ({ ...row }));
      assert.ok(before.length, `${table} is populated`);
      assert.deepEqual(after, before, `${table} survives the archive round trip`);
    }
  } finally {
    target.db.close();
  }
}
