import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { contract } from './contract.mjs';
import { runtime } from './move-in/runtime.mjs';
import { assertReport } from './move-in/report-validator.mjs';

const sourceFiles = await Promise.all(['appointments.csv','clients.csv'].map(async name =>
  ({name,bytes:await readFile(new URL(`move-in/fixtures/acuity/${name}`,import.meta.url))})));
const choices = {acuityConfirmedOnly:true,acuityCalendar:'North Studio'};
const measures = ['bookings','booking_occurrences','booking_answers','client_profiles','client_notes','client_aliases','event_types',
  'move_in_targets','ik_jobs','delivery_outbox','delivery_attempts','base_mail_dispatch'];
const json = async (request, status=200) => {
  const response = await request;
  if (!response.ok) {
    const error = (await response.json().catch(()=>null))?.error;
    assert.fail(`Expected HTTP ${status}, got ${response.status} (${error?.code??'unknown'}): ${error?.message??''}`);
  }
  assert.equal(response.status,status);
  return response.json();
};
const count = async (rt, table) => (await rt.db.prepare(`SELECT count(*) AS n FROM ${table}`).first()).n;
const state = async rt => Object.fromEntries(await Promise.all(measures.map(async table =>
  [table,(await rt.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results])));
const by = (row, sourceId) => row.items.filter(item=>item.sourceId.endsWith(`/${sourceId}`));
const clientPath = email => `/api/app/clients/history?email=${encodeURIComponent(email)}`;

contract('MIGRATE-002', 'Acuity appointment and client CSVs reconcile native records, preserve five invitee views, stay silent and replay unchanged', async test => {
  const rt = await runtime();
  try {
    const profile={handle:'north-studio',name:'North Studio',title:'Design consultations',biography:'A fictional design studio.',timezone:'America/New_York',focusAreas:[],socialProof:[]};
    await json(rt.api('/api/app/profile',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(profile)}));
    const before = await state(rt);
    const started = performance.now();
    const {report,uploadIdentity} = await json(rt.upload('preview',sourceFiles,{choices}));
    const previewMs = Math.round(performance.now()-started);
    assertReport(report);
    assert.deepEqual(await state(rt),before,'preview writes nothing');
    assert.deepEqual(report.counts.bookings,{read:129,imported:125,changed:0,skipped:0,rejected:4});
    assert.deepEqual(report.counts.clients,{read:87,imported:85,changed:0,skipped:1,rejected:1});
    assert.deepEqual(report.counts.eventTypes,{read:3,imported:0,changed:3,skipped:0,rejected:0});
    assert.deepEqual(report.counts.calendars,{read:2,imported:0,changed:0,skipped:2,rejected:0});
    assert.ok(by(report,81000901).some(item=>item.outcome==='rejected'&&item.reason.includes('ambiguous')));
    assert.ok(by(report,81000902).some(item=>item.outcome==='rejected'&&item.reason.includes('single scheduling host')));
    assert.ok(by(report,81000903).some(item=>item.outcome==='rejected'&&item.reason.includes('did not export a calendar')));
    assert.ok(report.items.some(item=>item.outcome==='rejected'&&item.reason.includes('Duplicate Acuity appointment ID')));
    assert.ok(report.items.some(item=>item.reason.includes('private Acuity link')));
    assert.ok(!JSON.stringify(report).includes('private-reference.pdf'));

    let applied=await json(rt.upload('apply',sourceFiles,{choices,acknowledged:true,fingerprint:report.fingerprint}));
    const jobId=applied.job.id;
    for(let attempts=0;applied.job.state!=='completed';attempts++){
      assert.ok(attempts<250,'bounded resume reaches completion');
      applied=await json(rt.api(`/api/app/move-in/jobs/${jobId}/resume`,{method:'POST'}));
    }
    const applyMs = Math.round(performance.now()-started)-previewMs;
    assert.equal(await count(rt,'bookings'),125);
    assert.equal(await count(rt,'booking_occurrences'),125);
    assert.equal(await count(rt,'client_profiles'),85);
    assert.equal(await count(rt,'event_types'),3);
    assert.equal((await rt.db.prepare('SELECT count(*) AS n FROM booking_occurrences WHERE blocks_time=1').first()).n,113);
    const clients = await json(rt.api('/api/app/clients'));
    assert.equal(clients.totalCount,85);
    assert.ok(clients.clients.some(client=>client.email==='client-085@example.com'&&client.bookingCount===0));
    const standalone = await json(rt.api(clientPath('client-085@example.com')));
    assert.equal(standalone.totalCount,0);
    assert.equal(standalone.phone,'+1 202 555 0184');
    assert.equal((await json(rt.api(clientPath('client-003@example.com')))).notes[0].body,'DétailRésumé — '+'長いメモ。'.repeat(525));
    const original = await json(rt.api(clientPath('client-001@example.com')));
    assert.equal(original.notes[0].body,'She wrote, "blue, please".\nDeuxième ligne.');
    assert.equal(original.phone,'+1 202 555 0100');
    assert.equal(original.name,'Zoë Muñoz');

    const claims = JSON.parse(uploadIdentity.slice(0,uploadIdentity.lastIndexOf('.')));
    const reviewed = report.items.filter(item=>item.kind==='bookings'&&item.outcome==='imported');
    const expected=[
      [81000000,'Zoë Muñoz','Révision du studio','America/New_York','2027-03-05T14:00:00.000Z','Sketches, lighting\n“Blue” background'],
      [81000001,'李 小龍','Planning consult','America/Los_Angeles','2027-03-06T18:00:00.000Z','先看草图。'],
      [81000002,'Amélie O’Connor','Portfolio critique','Asia/Katmandu','2027-03-07T05:15:00.000Z','Définir les priorités.'],
      [81000003,'Aḥmad El‑Sayed','Révision du studio','America/New_York','2027-03-08T17:00:00.000Z','Discuss access and timing.'],
      [81000004,'Naledi Dlamini','Planning consult','Europe/Paris','2027-03-09T12:00:00.000Z','Review the portfolio.'],
    ];
    const sortedBookings=(await rt.db.prepare('SELECT b.id,b.invitee_email AS email,o.start_at AS start FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id ORDER BY o.start_at').all()).results;
    const {results:tokens} = await rt.db.prepare('SELECT booking_id,token_hash FROM booking_manage_tokens').all();
    const tokenHash = id => tokens.find(row=>row.booking_id===id)?.token_hash;
    const secret = 'synthetic-import-session-secret-at-least-32';
    const digest = value => createHash('sha256').update(value).digest('base64url');
    const capabilities = claims.nonces.map(nonce=>digest(`dial.move-in.manage.v1:${secret}:${nonce}`));
    for(const [index,[sourceId,name,title,zone,start,answer]] of expected.entries()){
      const email = `client-${String(index+1).padStart(3,'0')}@example.com`;
      const row = sortedBookings.find(value=>value.email===email&&value.start===start);
      assert.ok(row&&by(report,sourceId).some(item=>item.startAt===start));
      const owner = await json(rt.api(`/api/app/bookings/${row.id}`));
      const end = new Date(Date.parse(start)+30*60000).toISOString();
      assert.deepEqual([owner.inviteeName,owner.inviteeEmail,owner.eventTitle,owner.inviteeTimezone,owner.hostTimezone,
        owner.occurrence.startAt,owner.occurrence.endAt,owner.durationMinutes,owner.state,owner.locationLabel,owner.answers.map(value=>value.value)],
      [name,email,title,zone,'America/New_York',start,end,30,'confirmed','Location not included in Acuity export',[answer]]);
      const capability = capabilities.find(value=>digest(`${secret}:${value}`)===tokenHash(row.id));
      assert.ok(capability,'the reviewed private capability exists');
      const guest = await json(rt.api(`/api/public/manage/${capability}`,{headers:{cookie:''}}));
      assert.deepEqual([guest.event.eventTitle,guest.event.durationMinutes,guest.host.name,guest.host.timezone,guest.inviteeTimezone,
        guest.occurrence.startAt,guest.occurrence.endAt,guest.state,guest.location.label],
      [title,30,'North Studio','America/New_York',zone,start,end,'confirmed','Location not included in Acuity export']);
      assert.ok(!JSON.stringify(guest).includes('Owner-only note'));
    }
    assert.equal(reviewed.length,125);
    const after = await state(rt);
    const replayStart = performance.now();
    const second = (await json(rt.upload('preview',sourceFiles,{choices}))).report;
    assert.equal(second.state,'already here');
    assert.equal(second.fingerprint,report.fingerprint);
    const replay = await json(rt.upload('apply',sourceFiles,{choices,acknowledged:true,fingerprint:second.fingerprint}));
    assert.deepEqual([replay.job.id,replay.job.state],[jobId,'completed']);
    assert.deepEqual(await state(rt),after,'replay changes no native, delivery or job rows');
    for(const table of ['delivery_outbox','delivery_attempts','base_mail_dispatch'])assert.equal(await count(rt,table),0);
    assert.deepEqual(rt.calls,[]);
    assert.deepEqual(await json(rt.api('/__fixtures/queue-count')),{queueCalls:0});
    test.diagnostic(JSON.stringify({previewMs,applyMs,replayMs:Math.round(performance.now()-replayStart),bookings:125,clients:85,events:3,sampled:5}));
  } finally { await rt.close(); }
});

contract(['MIGRATE-002','DATA-002'], 'Acuity cancellation is inert and erasing a standalone client withdraws its import custody', async () => {
  const rt = await runtime();
  const request = (path, body, method='POST') => rt.api(path, {method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  try {
    const profile={handle:'north-studio',name:'North Studio',title:'Design',biography:'A fictional studio.',timezone:'America/New_York',focusAreas:[],socialProof:[]};
    await json(request('/api/app/profile',profile,'PATCH'));
    const appointments='Start Time,End Time,First Name,Last Name,Email,Type,Calendar,Date Scheduled,Appointment ID,Canceled\r\n'
      +'2/4/2027 10:00 AM,2/4/2027 10:30 AM,Isa,Marin,isa@example.com,Review,North Studio,1/2/2027 9:00 AM,81002000,Yes\r\n';
    const clients='Name,Email,Phone,Notes,Days Since Last Appointment\r\n'
      +'Bela Sá,bela@example.com,+1 202 555 0105,A private note for removal,\r\n';
    const files=[{name:'Acuity Appointments (1).csv',bytes:Buffer.from(appointments)},{name:'Clients.csv',bytes:Buffer.from(clients)}];
    const anonymous = await rt.api('/api/app/move-in/preview',{method:'POST',headers:{cookie:''}});
    assert.equal(anonymous.status,401);
    const response = await rt.upload('preview',files);
    assert.equal(response.status,200);
    const {report}=await response.json();
    let result=await json(rt.upload('apply',files,{acknowledged:true,fingerprint:report.fingerprint}));
    for(let attempts=0;result.job.state!=='completed';attempts++){
      assert.ok(attempts<16);
      result=await json(rt.api(`/api/app/move-in/jobs/${result.job.id}/resume`,{method:'POST'}));
    }
    const booked=await rt.db.prepare('SELECT state FROM bookings').first();
    assert.equal(booked.state,'cancelled');
    assert.equal((await rt.db.prepare('SELECT blocks_time FROM booking_occurrences').first()).blocks_time,0);
    assert.equal(await count(rt,'booking_manage_tokens'),0);
    assert.deepEqual(await json(rt.api('/__fixtures/queue-count')),{queueCalls:0});
    assert.deepEqual(rt.calls,[]);
    const email='bela@example.com';
    const review=await json(request('/api/app/privacy/preview',{email}));
    const erased=await json(request('/api/app/privacy/erase',{email,confirmation:review.confirmation,expiresAt:review.expiresAt}));
    assert.equal(erased.localComplete,true);
    assert.equal((await json(rt.api('/api/app/clients'))).totalCount,1,'only the cancelled booking client remains');
    assert.equal(await count(rt,'client_profiles'),0);
    assert.equal(await count(rt,'client_notes'),0);
    const originals = await json(rt.api(`/__fixtures/import-custody/${result.job.id}`));
    assert.ok(!JSON.stringify(originals).includes('A private note for removal'));
    assert.ok(!JSON.stringify(originals).includes(email));
    assert.equal((await rt.upload('preview',files)).status,400,'the erased original cannot be replayed');
  } finally { await rt.close(); }
});
