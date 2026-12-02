import assert from 'node:assert/strict';
import { contract } from './contract.mjs';
import { runtime, saved } from './move-in/runtime.mjs';
import { refreshManifest } from './move-in/capacity.mjs';

const asOf = '2026-12-02T12:00:00.000Z';

async function company(edit = () => {}) {
  const files = await saved('cedar-bridge');
  const byName = Object.fromEntries(files.map(file => [file.name, JSON.parse(file.bytes)]));
  const manifest = byName['manifest.json'];
  const pages = {};
  for (const entry of manifest.files) {
    if (pages[entry.resource]) continue;
    const page = byName[entry.name];
    pages[entry.resource] = page;
    if (page.collection) {
      page.collection = page.collection.slice(0, entry.resource === 'memberships' ? 3 : 1);
      page.pagination = {count: page.collection.length, next_page: null, previous_page: null, next_page_token: null, previous_page_token: null};
    }
  }
  edit(pages);
  const schedules = new Set(pages.memberships.collection.map(member=>member.user.uri));
  manifest.files = manifest.files.filter(entry => entry.resource === 'schedules' ? schedules.has(byName[entry.name].collection[0].user) : pages[entry.resource] === byName[entry.name]);
  return refreshManifest([...manifest.files.map(entry => entry.name), 'manifest.json'].map(name => ({name, bytes:Buffer.from(JSON.stringify(byName[name]))})));
}

async function complete(rt, files) {
  const review = await rt.upload('preview', files, {asOf});
  assert.equal(review.status, 200);
  const {report} = await review.json();
  const response = await rt.upload('apply', files, {fingerprint:report.fingerprint, acknowledged:true});
  assert.equal(response.status, 200);
  let {job} = await response.json();
  for (let i=0; job.state !== 'completed' && i<=job.total; i++) {
    const next = await rt.api(`/api/app/move-in/jobs/${job.id}/resume`, {method:'POST'});
    assert.equal(next.status, 200);
    ({job} = await next.json());
  }
  assert.equal(job.state, 'completed');
  return job;
}

contract(['DATA-003','MIGRATE-001'], 'organization review preserves price and scheduling boundaries and refuses ambiguous access', async t => {
  const rt = await runtime({ownerEmail:'owner@example.com'});
  const preview = async edit => rt.upload('preview', await company(edit), {asOf});
  try {
    await t.test('paid Calendly event cannot become a free Dial event', async () => {
      const response = await preview(pages => {pages.event_types.collection[0].is_paid = true;});
      assert.equal(response.status, 200);
      const {report} = await response.json();
      assert.equal(report.events[0].mapped, null, 'No usable price or currency is in the event type');
      assert.ok(report.items.some(item => item.kind === 'eventTypes' && /pay|paid|price/i.test(item.reason)));
      assert.equal(report.counts.bookings.imported, 0);
    });
    await t.test('published increment and buffer fields survive in native event values', async () => {
      const files = await company(pages => Object.assign(pages.event_types.collection[0], {start_time_increment:45, before_buffer:10, after_buffer:20}));
      const response = await rt.upload('preview', files, {asOf});
      assert.equal(response.status, 200);
      const {report} = await response.json();
      const [event] = report.events[0].mapped.tables.event_types;
      assert.deepEqual([event.slot_increment_minutes, event.before_buffer_minutes, event.after_buffer_minutes], [45,10,20]);
    });
    await t.test('a capture from a different owner cannot populate this workspace', async () => {
      const result = await preview(pages => {
        pages.user.resource.email = 'other-owner@example.com';
        pages.memberships.collection[0].user.email = pages.user.resource.email;
      });
      assert.equal(result.status, 400);
      assert.equal(await rt.db.prepare('SELECT count(*) FROM ik_jobs').first('count(*)'), 0);
    });
    await t.test('an ambiguous normalized email cannot be granted the first role in file order', async () => {
      const response = await preview(pages => {pages.memberships.collection[2].user.email = pages.memberships.collection[1].user.email.toUpperCase();});
      assert.equal(response.status, 400);
    });
    await t.test('over-capacity roster blocks the whole review', async () => {
      const response = await preview(pages => {
        const rows = pages.memberships.collection;
        const base = rows[2];
        while (rows.length <= 300) {
          const suffix = String(rows.length + 1);
          rows.push({...base,uri:base.uri+suffix,user:{...base.user,uri:base.user.uri+suffix,email:`person-${suffix}@example.com`}});
        }
        pages.memberships.pagination.count = rows.length;
      });
      assert.equal(response.status, 400);
      assert.match((await response.json()).error.message, /300/);
      assert.equal(await rt.db.prepare('SELECT count(*) FROM oa_operators').first('count(*)'), 1);
    });
    await t.test('an omitted leading page cannot turn a partial roster into a complete import', async () => {
      const files = await company();
      const manifest = files.find(file => file.name === 'manifest.json');
      const value = JSON.parse(manifest.bytes);
      value.files.find(file => file.resource === 'memberships').page = 2;
      manifest.bytes = Buffer.from(JSON.stringify(value));
      const response = await rt.upload('preview', files, {asOf});
      assert.equal(response.status, 400);
    });
    for (const omitted of ['invitations-1.json','schedules-02.json']) {
      await t.test('missing an entire response file blocks the company move: '+omitted, async () => {
        const files = (await company()).filter(file=>file.name!==omitted);
        const manifest = files.find(file=>file.name==='manifest.json');
        const value = JSON.parse(manifest.bytes);
        value.files = value.files.filter(entry=>entry.name!==omitted);
        manifest.bytes = Buffer.from(JSON.stringify(value));
        assert.equal((await rt.upload('preview',files,{asOf})).status,400);
      });
    }
    await t.test('an event cannot copy another host’s schedule', async () => {
      const response = await preview(pages => {
        pages.event_availability.collection[0].availability_rule.uri = 'https://api.calendly.com/user_availability_schedules/cedar-02';
      });
      assert.equal(response.status,200);
      const {report} = await response.json();
      assert.equal(report.events[0].mapped,null);
      assert.equal(report.counts.bookings.imported,0);
      assert.match(report.items.find(item=>item.kind==='eventTypes').reason,/host/i);
    });
    await t.test('availability rule type selects the weekday in the published response example', async () => {
      const response = await preview(pages => {pages.schedules.collection[0].rules = [
        {type:'wday',wday:'sunday',date:'2022-12-31',intervals:[{from:'08:30',to:'09:30'}]},
      ];});
      assert.equal(response.status, 200);
      const {report} = await response.json();
      const windows = report.events[0].mapped?.tables.recurring_availability_windows ?? [];
      assert.deepEqual(windows.map(row => [row.weekday,row.start_minute,row.end_minute]), [[0,510,570]]);
    });
    await t.test('dropped meeting notes and hosting access are accounted for by source ID', async () => {
      const response = await preview(pages => {
        pages.scheduled_events.collection[0].meeting_notes_plain = 'Bring the renewal agreement';
        pages.memberships.collection[2].role = 'user';
      });
      assert.equal(response.status, 200);
      const {report} = await response.json();
      const losses = report.items.filter(item => item.kind === 'sourceFields' && item.outcome === 'skipped');
      assert.ok(losses.some(item => item.sourceId.endsWith('scheduled_events/cedar-001') && item.name === 'meeting_notes_plain'));
      for (const suffix of ['02','03']) assert.ok(losses.some(item => item.sourceId.endsWith('organization_memberships/cedar-'+suffix) && item.name === 'host_access'));
    });
    assert.deepEqual(rt.calls, []);
  } finally {
    await rt.close();
  }
});

contract(['DATA-002','DATA-003'], 'removing a matched operator withdraws their saved membership and original files', async () => {
  const rt = await runtime({ownerEmail:'owner@example.com'});
  try {
    const files = await company();
    const member = JSON.parse(files.find(file => file.name === 'memberships-1.json').bytes).collection[1];
    const id = '01JADQ6Q0N8ZQ5K0Y8M0000002';
    await rt.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,version,created_at) VALUES(?,?,?,'admin','active',1,0)").bind(id,member.user.email,member.user.name).run();
    const job = await complete(rt, files);
    const removed = await rt.api(`/api/app/operators/${id}/remove`, {method:'POST'});
    assert.equal(removed.status, 204);
    const retained = await rt.api(`/__fixtures/import-custody/${job.id}`);
    assert.equal(retained.status, 200);
    const custody = await retained.json();
    assert.ok(!JSON.stringify(custody.plan).includes(member.user.email), 'Removed operator address survived in normalized custody');
    assert.ok(custody.originals.length > 0);
    assert.ok(custody.originals.every(file => file.original.status === 'unavailable'));
    assert.equal((await rt.upload('preview', files, {asOf})).status, 400);
    const newer=await company(pages=>{pages.event_types.collection[0].name+=' updated';});
    assert.equal((await rt.upload('preview',newer,{asOf})).status,400,'Catch-up cannot retain the erased member in a new receipt');
  } finally {
    await rt.close();
  }
});

contract('DATA-003', 'the same Calendly user cannot mix two organizations in a catch-up', async () => {
  const rt = await runtime({ownerEmail:'owner@example.com'});
  try {
    await complete(rt, await company());
    const moved = await company(pages => {
      const org = 'https://api.calendly.com/organizations/other-company';
      pages.user.resource.current_organization = org;
      for (const membership of pages.memberships.collection) {
        membership.organization = org;
        membership.uri += '-new';
      }
      pages.invitations.collection = [];
      pages.invitations.pagination.count = 0;
    });
    const result = await rt.upload('preview', moved, {asOf});
    assert.equal(result.status, 400);
    assert.equal(await rt.db.prepare('SELECT count(*) FROM ik_jobs').first('count(*)'), 1);
  } finally {
    await rt.close();
  }
});

contract('DATA-002', 'erasing a cancelled attendee removes their receipt details and preserves the active booking', async () => {
  const rt = await runtime({ownerEmail:'owner@example.com'});
  try {
    const name = 'Former guest 407', email = 'former-407@example.com';
    let uri;
    const files = await company(pages => {
      const first = pages.invitees.collection[0];
      uri = first.uri + '-former';
      pages.invitees.collection.push({...first,uri,email,name,status:'canceled'});
      pages.invitees.pagination.count = 2;
      pages.scheduled_events.collection[0].invitees_counter.total = 2;
    });
    const job = await complete(rt,files);
    const post = (path,body) => rt.api(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    const review = await post('/api/app/privacy/preview',{email});
    assert.equal(review.status,200);
    const {confirmation,expiresAt} = await review.json();
    assert.equal((await post('/api/app/privacy/erase',{email,confirmation,expiresAt})).status,200);
    const response = await rt.api(`/api/app/move-in/jobs/${job.id}`);
    assert.equal(response.status,200);
    const {report} = await response.json();
    assert.ok(!report.items.some(item => item.sourceId === uri || item.name === name));
    const retained = await rt.api(`/__fixtures/import-custody/${job.id}`);
    assert.equal(retained.status,200);
    const custody = JSON.stringify((await retained.json()).plan);
    assert.ok(![email,name,uri].some(value => custody.includes(value)));
    assert.equal(await rt.db.prepare('SELECT count(*) FROM bookings').first('count(*)'),1);
  } finally {
    await rt.close();
  }
});

contract('DATA-002', 'a failed native booking deletion leaves the Calendly receipt and original files untouched', async () => {
  const rt = await runtime({ownerEmail:'owner@example.com'});
  try {
    const job = await complete(rt, await company());
    const booking = await rt.db.prepare('SELECT id,invitee_email FROM bookings').first();
    const post = (path,body) => rt.api(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    const custody = async () => {
      const response = await rt.api('/__fixtures/import-custody/'+job.id);
      assert.equal(response.status,200);
      return response.json();
    };
    const before = await custody();
    const review = await post('/api/app/privacy/preview',{email:booking.invitee_email});
    assert.equal(review.status,200);
    const {confirmation,expiresAt} = await review.json();
    await rt.db.prepare("CREATE TRIGGER fail_native_delete AFTER DELETE ON bookings BEGIN SELECT RAISE(ABORT,'failed local deletion'); END").run();
    const failed = await post('/api/app/privacy/erase',{email:booking.invitee_email,confirmation,expiresAt});
    assert.ok(failed.status >= 500);
    await failed.arrayBuffer();
    assert.deepEqual(await rt.db.prepare('SELECT id,invitee_email FROM bookings').first(),booking);
    assert.ok(JSON.stringify(await custody()) === JSON.stringify(before),'Import receipt and originals must survive a failed native erasure');
  } finally {
    await rt.close();
  }
});
