import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { contract } from './contract.mjs';
import { runtime, saved } from './move-in/runtime.mjs';
import { refreshManifest } from './move-in/capacity.mjs';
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

const appointmentHeader = 'Start time and date,End time and date,Time zone,Client first name,Client last name,Phone number,Email address,Appointment type,Calendar,Price,If the appointment was paid,Amount paid online,Discount codes used,Notes,Date scheduled,Label,If the appointment was scheduled by a client or an Acuity user,Appointment ID';
const clientHeader = 'Client name,Client email address,Client phone number,Notes on the client file,Days since last appointment';
const csv = (name, header, rows) => ({name,bytes:Buffer.from([header,...rows].join('\r\n')+'\r\n')});
const appointment = (id, hour, calendar='North Studio', name='Ada') =>
  `4/${id-81003000}/2027 ${hour}:00 AM,4/${id-81003000}/2027 ${hour}:30 AM,America/New_York,${name},Marin,,${name.toLowerCase()}@example.test,Review,${calendar},$82.37,Yes,$62.37,SPRING,Staff note,1/5/2027 9:00 AM,Returning,Client,${id}`;
const appts = (...rows) => csv('Appointments.csv',appointmentHeader,rows);
const clientsCsv = (...rows) => csv('Clients.csv',clientHeader,rows);
const saveHost = rt => json(rt.api('/api/app/profile',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({
  handle:'north-studio',name:'North Studio',title:'Design',biography:'A fictional studio.',timezone:'America/New_York',focusAreas:[],socialProof:[],
})}));
const preview = async (rt,files,selected=choices) => (await json(rt.upload('preview',files,{choices:selected}))).report;
async function applyReview(rt,files,report,selected=choices) {
  let result=await json(rt.upload('apply',files,{choices:selected,acknowledged:true,fingerprint:report.fingerprint}));
  for(let attempts=0;result.job.state!=='completed';attempts++){
    assert.ok(attempts<30);
    result=await json(rt.api(`/api/app/move-in/jobs/${result.job.id}/resume`,{method:'POST'}));
  }
  return result;
}

contract('MIGRATE-002','documented export headings preserve client details and account for paid-state and scheduler columns',async()=>{
  const rt=await runtime();
  try {
    await saveHost(rt);
    const files=[appts(appointment(81003001,9)),clientsCsv('Ada Marin,ada@example.test,+1 202 555 0112,Private client note,',',,,,')];
    const {report}=await applyReview(rt,files,await preview(rt,files));
    assert.deepEqual(report.counts.clients,{read:2,imported:1,changed:0,skipped:0,rejected:1});
    const {phone,notes}=await json(rt.api(clientPath('ada@example.test')));
    assert.equal(phone,'+1 202 555 0112');
    assert.deepEqual(notes.map(note=>note.body),['Private client note']);
    assert.equal(await count(rt,'booking_answers'),0);
    assert.equal(await count(rt,'booking_payments'),0);
    assert.equal(await count(rt,'payment_movements'),0);
    const losses=by(report,81003001).filter(item=>item.kind==='settings'&&item.outcome==='skipped').map(item=>item.name);
    assert.ok(losses.includes('If the appointment was paid'));
    assert.ok(losses.includes('If the appointment was scheduled by a client or an Acuity user'));
  } finally { await rt.close(); }
});

contract('MIGRATE-002','Acuity apply leaves enabled booking webhook subscriptions silent and keeps booking history',async()=>{
  const rt=await runtime();
  try {
    await saveHost(rt);
    await rt.db.prepare("INSERT INTO webhook_subscriptions(id,endpoint,events_json,scope,secret_ciphertext,enabled,created_at,updated_at) VALUES('fixture-hook','https://receiver.example.test/','[\"booking.created.v1\"]','workspace','fixture-ciphertext',1,'2027-01-01','2027-01-01')").run();
    const files=[appts(appointment(81003001,9))];
    await applyReview(rt,files,await preview(rt,files));
    assert.equal(await count(rt,'booking_history'),1);
    assert.equal(await count(rt,'webhook_deliveries'),0);
    assert.equal(await count(rt,'webhook_subscriptions'),1);
  } finally { await rt.close(); }
});

async function paidHold(rt) {
  await rt.db.prepare(`INSERT INTO payment_holds(id,nonce_id,event_type_id,account_id,state,start_at,end_at,occupied_start_at,occupied_end_at,host_date,amount_cents,return_token_hash,return_expires_at,expires_at,created_at,updated_at)
    VALUES('fixture-hold','fixture-nonce','fixture-event','fixture-account','processing',?,?,?,?,'2027-04-01',8237,'fixture-hash','2027-04-01','2027-04-01','2027-01-01','2027-01-01')`)
    .bind('2027-04-01T13:00:00.000Z','2027-04-01T13:30:00.000Z','2027-04-01T13:00:00.000Z','2027-04-01T13:30:00.000Z').run();
}

contract('MIGRATE-002','a live checkout is counted as a conflict and the completed receipt leaves its payment hold intact',async()=>{
  const rt=await runtime();
  try {
    await saveHost(rt);
    await paidHold(rt);
    const files=[appts(appointment(81003001,9))];
    const report=await preview(rt,files);
    assert.equal(report.bookingCounts.overlapping,1);
    const hold=await rt.db.prepare('SELECT * FROM payment_holds').first();
    await applyReview(rt,files,report);
    assert.equal(await count(rt,'bookings'),0);
    assert.deepEqual(await rt.db.prepare('SELECT * FROM payment_holds').first(),hold);
  } finally { await rt.close(); }
});

contract('MIGRATE-002','a checkout started during a paused import keeps the slot on resume',async()=>{
  const rt=await runtime();
  try {
    await saveHost(rt);
    const files=[appts(appointment(81003001,9))];
    const report=await preview(rt,files);
    const {job}=await json(rt.upload('apply',files,{choices,acknowledged:true,fingerprint:report.fingerprint}));
    assert.equal(await count(rt,'bookings'),0,'booking is still pending');
    await paidHold(rt);
    let state=job.state;
    for(let attempts=0;attempts<10&&state!=='completed';attempts++){
      const response=await rt.api(`/api/app/move-in/jobs/${job.id}/resume`,{method:'POST'});
      if(!response.ok)break;
      state=(await response.json()).job.state;
      assert.notEqual(state,'completed','a newer checkout still holds the appointment time');
    }
    assert.equal(await count(rt,'bookings'),0);
    assert.equal((await rt.db.prepare('SELECT state FROM payment_holds').first()).state,'processing');
  } finally { await rt.close(); }
});

contract('MIGRATE-002','catch-up reports every uploaded row and can carry a previously rejected row without changing kept records',async()=>{
  const rt=await runtime();
  try {
    await saveHost(rt);
    const files=[appts(appointment(81003001,9),appointment(81003002,10,'South Studio','Ben')),clientsCsv('Ada Marin,ada@example.test,,,','Ben Marin,ben@example.test,,,')];
    const first=await applyReview(rt,files,await preview(rt,files));
    assert.equal(first.report.counts.bookings.rejected,1);
    const north=await rt.db.prepare("SELECT * FROM bookings WHERE invitee_email='ada@example.test'").first();
    const southChoices={...choices,acuityCalendar:'South Studio'};
    const report=await preview(rt,files,southChoices);
    assertReport(report);
    assert.equal(report.mode,'catch-up');
    assert.equal(report.counts.bookings.read,2);
    assert.equal(report.counts.clients.read,2);
    assert.equal(report.alreadyHere.bookings,1);
    assert.equal(report.alreadyHere.clients,2);
    assert.equal(by(report,81003002).find(item=>item.kind==='bookings').outcome,'imported');
    const second=await applyReview(rt,files,report,southChoices);
    assert.notEqual(second.job.id,first.job.id);
    assert.equal(await count(rt,'bookings'),2);
    assert.equal(await count(rt,'client_profiles'),2);
    assert.deepEqual(await rt.db.prepare("SELECT * FROM bookings WHERE invitee_email='ada@example.test'").first(),north);
    const repeat=await applyReview(rt,files,await preview(rt,files,southChoices),southChoices);
    assert.equal(repeat.job.id,second.job.id);
  } finally { await rt.close(); }
});

contract('MIGRATE-002','a range-limited catch-up compares rows it contains without declaring omitted appointments missing',async()=>{
  const rt=await runtime();
  try {
    await saveHost(rt);
    const original=[appts(appointment(81003001,9),appointment(81003002,10,'North Studio','Ben'))];
    await applyReview(rt,original,await preview(rt,original));
    const narrow=[appts(appointment(81003002,11,'North Studio','Ben'))];
    const report=await preview(rt,narrow);
    assert.deepEqual(report.differences.map(item=>item.kind),['moved']);
    assert.equal(report.differences[0].sourceStartAt,'2027-04-02T15:00:00.000Z');
  } finally { await rt.close(); }
});

contract('MIGRATE-002','an explicitly marked Acuity no-show remains a no-show in native client history',async()=>{
  const rt=await runtime();
  try {
    await saveHost(rt);
    const files=[csv('Appointments.csv',appointmentHeader+',Status',[
      appointment(81003001,9).replaceAll('4/1/2027','12/1/2026')+',No Show',
    ])];
    const report=await preview(rt,files);
    assert.equal(report.counts.bookings.imported,1);
    await applyReview(rt,files,report);
    const {bookings:[booking]}=await json(rt.api(clientPath('ada@example.test')));
    assert.equal(booking.state,'confirmed');
    assert.equal(booking.attendance.status,'no_show');
    assert.equal((await rt.db.prepare('SELECT blocks_time FROM booking_occurrences').first()).blocks_time,0);
    assert.equal(await count(rt,'booking_manage_tokens'),0);
  } finally { await rt.close(); }
});

contract('DATA-003','Acuity-only mapping cannot bypass a Calendly booking location requirement',async()=>{
  const rt=await runtime();
  try {
    const files=await saved('solo');
    const file=files.find(item=>item.name==='scheduled_events-1.json');
    const page=JSON.parse(file.bytes),row=page.collection[0];
    row.location={};
    row.acuity={reason:'',calendar:'North Studio'};
    file.bytes=Buffer.from(JSON.stringify(page));
    const report=await preview(rt,refreshManifest(files),{});
    assert.equal(report.items.find(item=>item.kind==='bookings'&&item.sourceId===row.uri).outcome,'rejected');
  } finally { await rt.close(); }
});

contract('DATA-002','an erased Acuity appointment or client cannot reappear in a revised capture',async()=>{
  const rt=await runtime();
  const post = (path,body) => json(rt.api(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
  try {
    await saveHost(rt);
    const initial=[appts(appointment(81003001,9,'South Studio')),clientsCsv('Ada Marin,ada@example.test,,Private note,')];
    const applied=await applyReview(rt,initial,await preview(rt,initial));
    assert.equal(applied.report.counts.bookings.rejected,1);
    const email='ada@example.test';
    const {confirmation,expiresAt}=await post('/api/app/privacy/preview',{email});
    assert.equal((await post('/api/app/privacy/erase',{email,confirmation,expiresAt})).localComplete,true);
    const corrected=[appts(appointment(81003001,9)),clientsCsv('Ada Marin,ada@example.test,,Revised note,')];
    for(const file of corrected)assert.equal((await rt.upload('preview',[file],{choices})).status,400);
    assert.equal(await count(rt,'client_profiles'),0);
    assert.equal(await count(rt,'bookings'),0);
  } finally { await rt.close(); }
});

contract('MIGRATE-002','repeated client addresses have distinct receipt rows and preserve the kept client',async()=>{
  const rt=await runtime();
  try {
    const files=[clientsCsv('Ada Marin,ada@example.test,,First note,','Ada Alternate,ada@example.test,,Other note,')];
    const report=await preview(rt,files);
    const rows=report.items.filter(item=>item.kind==='clients');
    assert.equal(rows.length,2);
    assert.equal(new Set(rows.map(item=>item.sourceId)).size,2);
    assert.deepEqual(rows.map(item=>item.outcome),['imported','skipped']);
    await applyReview(rt,files,report);
    const client=await json(rt.api(clientPath('ada@example.test')));
    assert.equal(client.name,'Ada Marin');
    assert.deepEqual(client.notes.map(note=>note.body),['First note']);
  } finally { await rt.close(); }
});
