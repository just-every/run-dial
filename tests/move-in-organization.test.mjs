import assert from 'node:assert/strict';
import { deriveOpaqueToken } from '../src/core/platform/auth/tokens.ts';
import { contract } from './contract.mjs';
import { runtime, saved } from './move-in/runtime.mjs';
import { assertReport } from './move-in/report-validator.mjs';

const asOf = '2026-12-02T12:00:00.000Z';

async function ok(response, description) {
  assert.ok(response.ok, `${description}: HTTP ${response.status}`);
  return response.json();
}

async function finish(api, result, final) {
  const deadline = performance.now() + 180_000;
  while (result.job.state !== final) {
    assert.ok(performance.now()<deadline, `Timed out at checkpoint ${result.job.checkpoint}`);
    assert.ok(!['failed','completed','undone','rolled_back'].includes(result.job.state), `Unexpected job state ${result.job.state}`);
    result = await ok(await api(`/api/app/move-in/jobs/${result.job.id}/resume`, {method:'POST',signal:AbortSignal.timeout(30_000)}), 'Continue the import');
  }
  return result;
}

const expected = {
  profile:[1,1,0], memberships:[24,24,0], invitations:[3,0,3], eventTypes:[7,4,3],
  schedules:[24,0,24], eventAvailability:[8,4,4], bookings:[48,40,8], invitees:[49,40,9],
};
const sourceKinds = {
  user:'profile', memberships:'memberships', invitations:'invitations', event_types:'eventTypes',
  schedules:'schedules', event_availability:'eventAvailability', scheduled_events:'bookings', invitees:'invitees',
};

contract(['DATA-003','MIGRATE-001'], 'a Calendly company capture carries active access and reconciles every source row without delivery or a second write', async t => {
  const rt = await runtime({ownerEmail:'owner@example.com',ownerName:'Maëlle Laurent'});
  try {
    const files=await saved('cedar-bridge');
    const json=Object.fromEntries(files.map(file=>[file.name,JSON.parse(file.bytes)]));
    const sourceIds={};
    for(const file of json['manifest.json'].files){
      const page=json[file.name];
      const kind=sourceKinds[file.resource];
      const ids=(sourceIds[kind]??=new Set());
      for (const row of page.collection??[page.resource]) {
        const id=row.uri??[row.event_type,row.availability_rule.user].filter(Boolean).join(' ');
        assert.ok(!ids.has(id), 'Fixture has a duplicate source identifier');
        ids.add(id);
      }
    }
    const native=async()=>Object.fromEntries(await Promise.all(['oa_operators','oa_tokens','oa_sessions','host_profiles','event_types','bookings','booking_occurrences','booking_answers','booking_manage_tokens','ik_jobs'].map(async table=>[table,(await rt.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results])));
    const before=await native();
    const start=performance.now();
    const preview=await ok(await rt.upload('preview',files,{asOf}), 'Preview the company capture');
    const reviewed=performance.now();
    assertReport(preview.report);
    assert.deepEqual(await native(),before);
    const report=preview.report;
    const bookingLosses=report.items.filter(item=>item.kind==='bookings'&&['skipped','rejected'].includes(item.outcome));
    t.diagnostic(`Booking disposition reasons: ${JSON.stringify(Object.groupBy(bookingLosses,item=>item.reason),(_key,value)=>Array.isArray(value)?value.length:value)}`);
    for(const [kind,[read,carried,lost]] of Object.entries(expected)){
      assert.equal(sourceIds[kind].size,read,kind);
      assert.deepEqual([report.counts[kind].read,report.counts[kind].imported+report.counts[kind].changed,report.counts[kind].skipped+report.counts[kind].rejected],[read,carried,lost],kind);
      const items=report.items.filter(item=>item.kind===kind);
      assert.deepEqual(new Set(items.map(item=>item.sourceId)),sourceIds[kind],kind);
      assert.ok(items.every(item=>item.reason.trim()),kind);
    }
    assert.ok(report.items.some(item=>item.kind==='sourceFields'&&item.name==='description_html'&&item.outcome==='skipped'));
    assert.ok(report.items.some(item=>item.kind==='sourceFields'&&item.name==='additional_info'&&item.outcome==='skipped'));
    assert.ok(report.items.some(item=>item.kind==='bookings'&&item.sourceId.endsWith('cedar-048')&&item.bookingOutcome==='skippedEvent'&&!item.destinationId));
    const initial=await ok(await rt.upload('apply',files,{fingerprint:report.fingerprint,acknowledged:true}), 'Create the reviewed job');
    const applied=await finish(rt.api,initial,'completed');
    const finished=performance.now();
    assert.deepEqual(applied.report.counts,report.counts);
    const after=await native();
    assert.equal(after.oa_operators.length,24);
    assert.deepEqual(after.oa_tokens,before.oa_tokens);
    assert.deepEqual(after.oa_sessions,before.oa_sessions);
    const access=await ok(await rt.api('/api/app/operators'), 'Read workspace access');
    assert.equal(access.operators.length,24);
    for(const source of json['memberships-1.json'].collection){
      const account=after.oa_operators.find(row=>row.email===source.user.email);
      assert.deepEqual([account.display_name,account.role,account.status],[source.user.name,source.role==='user'?'member':source.role,'active']);
      assert.equal(access.operators.find(row=>row.id===account.id).status,'active');
    }
    assert.equal(after.host_profiles.length,1);
    assert.equal(after.event_types.length,4);
    assert.equal(after.event_types.find(row=>row.slug==='legacy-intake').status,'disabled');
    assert.equal(after.bookings.length,40);
    assert.equal(after.booking_occurrences.filter(row=>row.blocks_time===0).length,15);
    assert.equal(after.booking_manage_tokens.length,25);
    assert.equal(after.bookings.filter(row=>row.state==='cancelled').length,3);
    assert.equal(after.bookings.filter(row=>row.invitee_email==='client-returning@example.com').length,3);

    const sourceEvents=[...json['scheduled_events-1.json'].collection,...json['scheduled_events-2.json'].collection];
    for(const n of [1,8,11,14,24,28,31,36]){
      const suffix=String(n).padStart(3,'0');
      const src=sourceEvents.find(item=>item.uri.endsWith(suffix));
      const person=json[`invitees-${suffix}.json`].collection[0];
      const id=report.items.find(item=>item.kind==='bookings'&&item.sourceId===src.uri).destinationId;
      const actual=await ok(await rt.api(`/api/app/bookings/${id}`), 'Read a sampled booking as owner');
      assert.deepEqual([actual.eventTitle,actual.inviteeName,actual.inviteeEmail,actual.inviteeTimezone,actual.hostTimezone,actual.occurrence.startAt,actual.occurrence.endAt,actual.locationValue,actual.state,actual.cancelledReason],[
        src.name,person.name,person.email,person.timezone,json['user-1.json'].resource.timezone,src.start_time,src.end_time,src.location.location,src.status==='canceled'?'cancelled':'confirmed',src.cancellation?.reason??null,
      ]);
      const [answer]=after.booking_answers.filter(row=>row.booking_id===id);
      assert.deepEqual([answer.question_label,JSON.parse(answer.value_json)],[person.questions_and_answers[0].question,person.questions_and_answers[0].answer]);
    }
    const claims=JSON.parse(preview.uploadIdentity.slice(0,preview.uploadIdentity.lastIndexOf('.')));
    const sorted=[...sourceEvents].sort((a,b)=>a.start_time.localeCompare(b.start_time)||a.uri.localeCompare(b.uri));
    for(const n of [11,14,24,31,36]){
      const suffix=String(n).padStart(3,'0'),index=sorted.findIndex(item=>item.uri.endsWith(suffix));
      const source=sorted[index],person=json[`invitees-${suffix}.json`].collection[0];
      const capability=await deriveOpaqueToken(claims.nonces[index],rt.sessionSecret,'dial.move-in.manage.v1');
      const response=await fetch(new URL(`/api/public/manage/${capability}`,rt.origin));
      assert.equal(response.status,200,'Customer can read their booking through its private capability');
      const customer=await response.json();
      assert.deepEqual([customer.event.eventTitle,customer.host.name,customer.host.timezone,customer.inviteeTimezone,customer.occurrence.startAt,customer.occurrence.endAt,customer.location.value,customer.state],[
        source.name,json['user-1.json'].resource.name,json['user-1.json'].resource.timezone,person.timezone,source.start_time,source.end_time,source.location.location,'confirmed',
      ]);
      assert.equal(Object.hasOwn(customer,'inviteeEmail'),false);
    }
    const again=await ok(await rt.upload('preview',files,{asOf}), 'Preview again');
    assert.equal(again.report.state,'already here');
    const replay=await ok(await rt.upload('apply',files,{fingerprint:again.report.fingerprint,acknowledged:true}), 'Replay reviewed bytes');
    assert.equal(replay.job.id,applied.job.id);
    assert.deepEqual(await native(),after);
    const sink=await ok(await rt.api('/__fixtures/queue-count'), 'Read local test queue');
    assert.equal(sink.queueCalls,0);
    assert.deepEqual(rt.calls,[]);
    for (const table of ['delivery_outbox','delivery_attempts','base_mail_dispatch','rer_mail_development_outbox']) {
      assert.equal(await rt.db.prepare(`SELECT count(*) AS total FROM ${table}`).first('total'),0,table);
    }
    t.diagnostic(`Preview ${Math.round(reviewed-start)} ms, apply through completion ${Math.round(finished-reviewed)} ms, replay and read checks ${Math.round(performance.now()-finished)} ms`);

    const undo=await ok(await rt.api(`/api/app/move-in/jobs/${applied.job.id}/undo`,{method:'POST'}),'Undo untouched company data');
    await finish(rt.api,undo,'undone');
    const restored=await native();
    for(const [table,rows] of Object.entries(before))if(table!=='ik_jobs')assert.deepEqual(restored[table],rows,table);
  } finally {
    await rt.close();
  }
});
