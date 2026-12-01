import { build } from 'esbuild';
import { agentUse } from './archive/agent-audit.mjs';
import { groupSeatArchiveJourney } from './archive/group-upgrade.mjs';
import { pollUpgrade } from './archive/poll-upgrade.mjs';
import { localeUpgrade, localeProjectionRestored } from './archive/locale-upgrade.mjs';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { contract } from './contract.mjs';
import { fixture, instant, testPlatform, sqliteBinding } from './archive/fixture.mjs';
import { createArchive } from './archive/artifact.mjs';
import { captures, operators, request, runtime, token } from './archive/auth.mjs';
import { migrationFiles, schemaModel, tableQuery, validateRows } from '../scripts/archive/schema.mjs';
import { restoreArchive } from './archive/artifact.mjs';
import { assertCoverage, exported, excluded } from '../scripts/archive/policy.mjs';
import { paymentErasureUpgrade, paidApprovalUpgrade, processorErasureUpgrade, reconciliationUpgrade, noticeUpgrade, entitlementUpgrade } from './archive/payment-erasure-upgrade.mjs';
import { clientUpgrade, clientProjectionRestored } from './archive/client-upgrade.mjs';
import { addRoundRobinBooking, poolEventId } from './archive/round-robin.mjs';

contract('DATA-001', 'held request offers round-trip as history without private link authority', async () => {
  const source = await fixture();
  const target = await schemaModel();
  try {
    const requestId = 'availability_requests-1';
    const linkId = 'synthetic-request-offer';
    const expires = '2026-10-08T00:00:00.000Z';
    const startAt = '2026-10-08T14:00:00.000Z', endAt = '2026-10-08T14:30:00.000Z';
    const slots = JSON.stringify([{ startAt, endAt, occupiedStartAt: startAt, occupiedEndAt: endAt, outsidePublishedHours: true }]);
    const capability = randomBytes(32).toString('base64url');
    const hash = randomBytes(32).toString('base64url');
    const url = `https://dial.example.test/book/host/planning?link=${capability}`;
    source.db.prepare(`INSERT INTO booking_links (id, event_type_id, kind, expires_at, offered_slots_json, hold_until, availability_request_id, created_at, updated_at)
      VALUES (?, 'event_types-1', 'single_use', ?, ?, ?, ?, ?, ?)`).run(linkId, expires, slots, expires, requestId, instant, instant);
    source.db.prepare('INSERT INTO booking_link_tokens VALUES (?, ?, ?, ?, ?)').run('synthetic-offer-credential', linkId, hash, instant, instant);
    source.db.prepare(`INSERT INTO delivery_outbox (id, kind, idempotency_key, request_id, payload_json, state, next_attempt_at, created_at, updated_at)
      VALUES (?, 'mail_send', ?, ?, ?, 'pending', ?, ?, ?)`).run(linkId, `offer:${linkId}`, requestId, JSON.stringify({
      to: 'invitee@example.test', recipientRole: 'invitee', subject: 'Approved times', requestOfferId: linkId,
      text: `Choose a time at ${url}`, html: `<a href="${url}">Choose a time</a>`,
    }), instant, instant, instant);

    const archive = await createArchive(testPlatform(source.db));
    const serialized = JSON.stringify(archive);
    assert.ok(!serialized.includes(capability) && !serialized.includes(hash), 'the archive carries no private offer capability');
    const destination = testPlatform(target.db);
    await restoreArchive(destination, archive);
    const query = 'SELECT * FROM booking_links WHERE id = ?';
    assert.deepEqual(target.db.prepare(query).get(linkId), source.db.prepare(query).get(linkId), 'every offer field, including its request and approved exception, survives');
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM booking_link_tokens').get().n, 0);
    const delivery = target.db.prepare('SELECT state, last_error_code, request_id, payload_json FROM delivery_outbox WHERE id = ?').get(linkId);
    assert.equal(delivery.state, 'failed');
    assert.equal(delivery.last_error_code, 'restored_historical_command');
    assert.equal(delivery.request_id, requestId);
    assert.equal(JSON.parse(delivery.payload_json).requestOfferId, linkId);
  } finally { source.db.close(); target.db.close(); }
});

contract('DATA-005', 'the conditional routing archive round trips form and submission records without handoff authority', async () => {
  const source = await fixture(), target = await schemaModel();
  try {
    const postBookingRedirect = { url: 'https://studio.example.test/booked', fields: ['event', 'utm_source'] };
    const conditional = {
      title: 'Planning route', questions: [{ key: 'intent', label: 'Intent', required: true }],
      rules: [{ id: 'consultation', mode: 'all', groups: [{ mode: 'any', conditions: [{ questionKey: 'intent', operator: 'equals', value: 'consult' }] }],
        outcome: { kind: 'event', eventTypeId: 'event_types-1', postBookingRedirect } }],
      fallback: { kind: 'url', url: 'https://studio.example.test/resources' },
    };
    source.db.prepare('UPDATE routing_forms SET config_json=?').run(JSON.stringify(conditional));
    source.db.prepare('UPDATE routing_submissions SET rule_id=?').run(conditional.rules[0].id);
    const handoffHash = 'synthetic-routing-handoff-hash', at = '2026-10-07T00:00:00.000Z';
    source.db.prepare(`INSERT INTO routing_capabilities(id,form_id,nonce_hash,expires_at,consumed_at,submission_id,created_at,updated_at,booking_handoff_hash,booking_handoff_expires_at,booking_redirect_json)
      VALUES ('routing-capability-1','routing_forms-1','synthetic-routing-submission-hash',?,?,'routing_submissions-1',?,?,?,?,?)`)
      .run('2026-10-07T00:15:00.000Z', at, at, at, handoffHash, '2026-10-07T02:00:00.000Z', JSON.stringify(postBookingRedirect));
    const archive = await createArchive(testPlatform(source.db));
    assert.equal(archive.tables.some(table => table.name === 'routing_capabilities'), false);
    assert.equal(JSON.stringify(archive).includes(handoffHash), false);
    const destination = testPlatform(target.db);
    await restoreArchive(destination, archive);
    for (const table of ['routing_forms', 'routing_submissions']) {
      const rows = db => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
      assert.deepEqual(archive.tables.find(entry => entry.name === table).rows, rows(source.db).map(row => ({ ...row })));
      assert.deepEqual(rows(target.db), rows(source.db));
    }
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM routing_capabilities').get().n, 0);
    assert.deepEqual(await createArchive(destination), archive);
  } finally { source.db.close(); target.db.close(); }
});

async function createEmailedOffer(db) {
  const compiled = await build({ entryPoints: ['src/core/features/booking-links/repository.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
  const { BookingLinksRepository } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
  const capability = randomBytes(32).toString('base64url');
  const hash = randomBytes(32).toString('base64url');
  const startAt = '2030-01-08T12:00:00.000Z', endAt = '2030-01-08T12:30:00.000Z';
  const { kind, id: offerId } = await new BookingLinksRepository(sqliteBinding(db)).create({
    kind: 'single_use', eventTypeId: 'event_types-1', expiresAt: endAt, offeredStarts: [startAt], holdHours: 48,
  }, hash, [{ startAt, endAt, occupiedStartAt: startAt, occupiedEndAt: endAt }], {
    recipient: 'archive-offer@example.test', host: { id: 'owner', email: 'owner@example.test' },
    hostName: 'Owner', eventTitle: 'Planning call', url: `https://dial.example.test/book/host/planning?link=${capability}`,
  });
  assert.equal(kind, 'created');
  return { offerId, capability, hash };
}

contract(['DATA-001', 'AGENT-003'], 'the emailed offer round-trips as history without mail or link authority', async () => {
  const source = await fixture();
  const target = await schemaModel();
  try {
    const { offerId, capability, hash } = await createEmailedOffer(source.db);
    const archive = await createArchive(testPlatform(source.db));
    assert.equal(JSON.stringify(archive).includes(capability), false, 'the offer URL never travels in queued mail');
    assert.equal(JSON.stringify(archive).includes(hash), false, 'the offer lookup hash never travels');
    const destination = testPlatform(target.db);
    await restoreArchive(destination, archive);
    const offerQuery = "SELECT * FROM booking_links WHERE id=?";
    assert.deepEqual(target.db.prepare(offerQuery).get(offerId), source.db.prepare(offerQuery).get(offerId));
    assert.equal(target.db.prepare("SELECT 1 FROM booking_link_tokens WHERE link_id=?").get(offerId), undefined);
    const offerMailQuery = "SELECT * FROM delivery_outbox WHERE json_extract(payload_json,'$.bookingOfferId')=? ORDER BY next_attempt_at";
    const sourceOfferMail = source.db.prepare(offerMailQuery).all(offerId);
    const restoredOfferMail = target.db.prepare(offerMailQuery).all(offerId);
    assert.equal(restoredOfferMail.length, 3);
    for (const [index, restored] of restoredOfferMail.entries()) {
      const original = sourceOfferMail[index];
      const { text, ...retained } = JSON.parse(original.payload_json);
      assert.ok(text.includes(capability));
      assert.deepEqual(JSON.parse(restored.payload_json), { ...retained, archiveHistorical: true });
      assert.deepEqual({ ...restored }, { ...original, payload_json: restored.payload_json, state: 'failed', last_error_code: 'restored_historical_command' });
    }
    assert.deepEqual(await createArchive(destination), archive);
  } finally {
    source.db.close();
    target.db.close();
  }
});

contract('DATA-001', 'the actual Base cancellation ledger survives the full populated census and unknown future schema remains refused', async () => {
  const source = await fixture(); const target = await schemaModel();
  try {
    const audit = await agentUse(sqliteBinding(source.db));
    assert.ok(audit.length >= 16, "native agent calls must leave retained audit facts");
    await entitlementUpgrade(source.db);
    await noticeUpgrade(source.db);
    await reconciliationUpgrade(source.db);
    await paymentErasureUpgrade(source.db);
    await paidApprovalUpgrade(source.db);
    await processorErasureUpgrade(source.db);
    const remembered=await clientUpgrade(source.db);
    const poll=await pollUpgrade(source.db);
    source.db.prepare("UPDATE meeting_polls SET state='closed', booking_id='bookings-1', booked_candidate_id='poll_candidates-1' WHERE id='meeting_polls-1'").run();
    await localeUpgrade(source.db);
    source.db.exec("UPDATE teams SET handle='planning' WHERE id='teams-1'");
    source.db.exec("UPDATE payment_movements SET stripe_customer_id='synthetic-dial-customer-1',stripe_customer_observed=1; UPDATE person_erasure_receipts SET stripe_sessions_retained=1; UPDATE anonymized_audit SET reason='Person erasure before payment confirmation'");
    source.db.exec("UPDATE event_types SET booking_horizon_mode='fixed_range', booking_start_date='2026-10-07', booking_end_date='2026-10-31', slot_increment_minutes=45");
    const names = source.db.prepare(tableQuery).all().map(row => row.name);
    assertCoverage(names);
    assert.ok(exported.includes('oa_invitation_cancellations'));
    assert.ok(Object.hasOwn(excluded, 'rer_mail_development_outbox'));
    assert.ok(!names.includes('development_magic_link_sink'));
    assert.deepEqual(source.db.prepare('PRAGMA table_info(oa_invitation_cancellations)').all().map(row => row.name), ['operator_id', 'operator_version']);
    // EVENT-009: a populated prior-schema database receives only additive defaults and an empty guest table.
    const prior = new DatabaseSync(':memory:');
    try {
      const migrations=await migrationFiles(),guestMigration=migrations.find(row=>row.file==='core/0072_invitee_guests.sql');
      for(const migration of migrations.filter(row=>row!==guestMigration))prior.exec(migration.sql);
      prior.exec('PRAGMA foreign_keys=OFF');
      const priorTriggers=prior.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger'").all();
      for(const trigger of priorTriggers)prior.exec(`DROP TRIGGER "${trigger.name}"`);
      const before={};
      for(const {name} of prior.prepare(tableQuery).all()) {
        if(name==='sqlite_sequence')continue;
        const columns=prior.prepare(`PRAGMA table_info("${name}")`).all().map(row=>row.name);
        const rows=source.db.prepare(`SELECT ${columns.map(column=>`"${column}"`).join(',')} FROM "${name}"`).all();
        prior.exec(`DELETE FROM "${name}"`);
        for(const row of rows)prior.prepare(`INSERT INTO "${name}" (${columns.map(column=>`"${column}"`).join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...columns.map(column=>row[column]));
        before[name]={columns,rows};
      }
      for(const trigger of priorTriggers)prior.exec(trigger.sql);
      prior.exec(guestMigration.sql);
      for(const [name,{columns,rows}] of Object.entries(before))assert.deepEqual(prior.prepare(`SELECT ${columns.map(column=>`"${column}"`).join(',')} FROM "${name}"`).all(),rows,`${name}: guest migration preserves prior rows`);
      for(const name of ['event_types','bookings'])assert.ok(prior.prepare(`SELECT guest_limit FROM ${name}`).all().every(row=>row.guest_limit===0),'existing rows keep guests disabled');
      assert.equal(prior.prepare('SELECT count(*) AS n FROM booking_guests').get().n,0);
    } finally { prior.close(); }
    // DATA-006: both current phone carriers remain personal booking custody.
    const phone = '+12025550101';
    source.db.prepare("UPDATE bookings SET location_type='invitee_phone',location_value=?").run(phone);
    source.db.prepare(`INSERT INTO booking_answers(id,booking_id,question_key,question_label,question_kind,value_json,created_at)
      SELECT id||'-phone',booking_id,'synthetic-dial-907','Phone','phone',?,created_at FROM booking_answers`).run(JSON.stringify(phone));
    // PAY-004 refuses a populated entitlement catalog before an archive can omit balances or carry code hashes.
    source.db.exec("INSERT INTO payment_products(id,event_type_id,kind,name,sessions,amount_cents,validity_days,created_at,updated_at) VALUES('synthetic-dial-archive-credit','event_types-1','package','Appointment credit',3,300,30,'2026-10-07T00:00:00.000Z','2026-10-07T00:00:00.000Z')");
    await assert.rejects(createArchive(testPlatform(source.db)), /archive-payment-entitlements-not-portable/);
    source.db.exec("DELETE FROM payment_products WHERE id='synthetic-dial-archive-credit'");
    source.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,version,created_at) VALUES(?,?,?,'admin','active',1,1791331200000)").run('synthetic-dial-archive-admin',['synthetic-dial-archive-admin','example.test'].join(String.fromCharCode(64)),'Synthetic Dial administrator');
    const compiled = await build({ entryPoints: ['src/core/features/event-types/duplicate.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
    const { duplicateEvent } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
    const workflowCopyId = await duplicateEvent(sqliteBinding(source.db), 'event_types-1');
    const copiedWorkflow = source.db.prepare('SELECT * FROM workflow_rules WHERE event_type_id=?').get(workflowCopyId);
    assert.ok(copiedWorkflow, 'the actual event duplication creates an attached workflow');
    assert.equal(copiedWorkflow.enabled, 1, 'local duplication preserves explicit enablement');
    assert.equal(copiedWorkflow.trigger_kind, 'booking-created', 'pre-existing workflows keep their original trigger');
    assert.notEqual(copiedWorkflow.id, source.db.prepare("SELECT id FROM workflow_rules WHERE event_type_id='event_types-1'").get().id);
    addRoundRobinBooking(source.db);
    const bookingMappings = [{ questionKey: 'goal', bookingKey: 'q_goal' }];
    const intakeConfig = {
      title: 'Planning route',
      questions: [{ key: 'goal', label: 'Your goal', required: true }],
      rules: [{ id: 'planning', questionKey: 'goal', equals: 'Plan', eventTypeId: 'event_types-1', bookingMappings }],
      defaultMessage: 'Contact the host',
      hosted: { carryUtm: true },
    };
    const intakeResult = { submissionId: 'routing_submissions-1', eventTypeId: 'event_types-1', bookingPath: '/book/host/event', bookingMappings };
    source.db.prepare('UPDATE routing_forms SET config_json=?').run(JSON.stringify(intakeConfig));
    source.db.prepare('UPDATE routing_submissions SET rule_id=?,result_json=?').run('planning', JSON.stringify(intakeResult));
    const followUpId = 'synthetic-dial-archive-follow-up';
    source.db.prepare(`INSERT INTO workflow_rules (id,name,event_type_id,operator_id,enabled,enabled_at,subject,text,
      delay_minutes,requires_attendance,created_at,updated_at)
      SELECT ?,name,event_type_id,operator_id,enabled,enabled_at,'Follow-up notes','Synthetic resources',75,1,created_at,updated_at
      FROM workflow_rules WHERE id=?`).run(followUpId, copiedWorkflow.id);
    const sourceFollowUp = source.db.prepare('SELECT * FROM workflow_rules WHERE id=?').get(followUpId);
    source.db.exec(`INSERT INTO group_waitlist_signup_nonces
      SELECT 'synthetic-dial-waitlist-selection','synthetic-dial-waitlist-hash',event_type_id,start_at,expires_at,created_at,updated_at
      FROM group_waitlist_entries LIMIT 1`);
    const noShow = source.db.prepare(`INSERT INTO workflow_rules
      (id, name, event_type_id, operator_id, trigger_kind, enabled, enabled_at, subject, text, created_at, updated_at)
      SELECT 'workflow-no-show', 'No-show rebooking', event_type_id, operator_id, 'no-show-rebooking',
             1, enabled_at, 'Choose a new time', 'Book another time.', created_at, updated_at
      FROM workflow_rules WHERE id = ? RETURNING *`).get(copiedWorkflow.id);
    const customReminderId = 'synthetic-dial-custom-reminder';
    source.db.prepare(`INSERT INTO workflow_rules
      (id,name,event_type_id,operator_id,enabled,enabled_at,subject,text,reminder_offset_minutes,created_at,updated_at)
      SELECT ?,'Custom reminder','event_types-1',operator_id,enabled,enabled_at,subject,text,15,created_at,updated_at
      FROM workflow_rules WHERE id=?`).run(customReminderId, copiedWorkflow.id);
    const reminderRow = source.db.prepare(`SELECT r.id AS ruleId,r.enabled_at AS enabledAt,r.subject,r.text,
      b.id AS bookingId,b.current_occurrence_id AS occurrenceId,b.invitee_email AS recipient
      FROM workflow_rules r JOIN bookings b ON b.event_type_id=r.event_type_id WHERE r.id=?`).get(customReminderId);
    assert.ok(reminderRow);
    const customDeliveryId = 'synthetic-dial-custom-delivery';
    const dueAt = '2026-10-07T14:45:00.000Z';
    const snapshot = { id: reminderRow.ruleId, enabledAt: reminderRow.enabledAt, subject: reminderRow.subject,
      text: 'Please prepare for {event name}. {manage link}', scheduledAt: dueAt };
    source.db.prepare(`INSERT INTO delivery_outbox
      (id,kind,idempotency_key,booking_id,occurrence_id,payload_json,state,attempts,next_attempt_at,created_at,updated_at)
      VALUES (?,'reminder',?,?,?,?, 'pending',1,?,?,?)`).run(
        customDeliveryId, customDeliveryId, reminderRow.bookingId, reminderRow.occurrenceId,
        JSON.stringify({ to: reminderRow.recipient, recipientRole: 'invitee', customReminder: snapshot,
          text: 'Rendered mail', wireMail: { text: 'Frozen mail' } }), dueAt, dueAt, dueAt,
      );
    const conversion = source.db.prepare(`UPDATE routing_submissions SET conversion_tracked=1, source='conference',
      booked_at='2026-10-07T00:00:00.000Z', booking_id='bookings-1' WHERE id='routing_submissions-1' RETURNING *`).get();
    const sourcePlatform = testPlatform(source.db);
    const logo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=', 'base64');
    const digest = createHash('sha256').update(logo).digest('hex');
    const logoKey = `brand/${digest}-${'1'.repeat(32)}.png`;
    const palette = { background: '#152233', ink: '#ffffff', accent: '#f3ce69', buttonInk: '#1d1c1a' };
    const overrides = { logoAsset: logoKey, colours: palette, bookingButtonText: 'Reserve my session' };
    source.db.prepare("UPDATE site_looks SET look = 'site', colours_json = ?, overrides_json = ?")
      .run(JSON.stringify({ read: { background: null, ink: null, accent: null, buttonInk: null }, used: palette, adjusted: [] }), JSON.stringify(overrides));
    sourcePlatform.objects.set(logoKey, { bytes: logo, contentType: 'image/png' });
    const archive = await createArchive(sourcePlatform);
    assert.deepEqual(archive.objects, [{ key: logoKey, size: logo.length, sha256: digest, contentType: 'image/png' }]);
    for (const table of ['teams', 'team_event_types']) {
      const rows = source.db.prepare(`SELECT * FROM ${table}`).all().map(row => ({ ...row }));
      assert.deepEqual(archive.tables.find(entry => entry.name === table).rows, rows, `${table}: the archive carries every team-page value`);
    }
    const archivedDelivery = archive.tables.find(table => table.name === 'delivery_outbox').rows.find(row => row.id === customDeliveryId);
    assert.equal(archivedDelivery.state, 'failed');
    assert.equal(archivedDelivery.last_error_code, 'restored_historical_command');
    assert.deepEqual(JSON.parse(archivedDelivery.payload_json), {
      to: reminderRow.recipient, recipientRole: 'invitee', customReminder: snapshot, archiveHistorical: true,
    }, 'archive keeps the historical template and strips rendered and frozen mail');
    assert.deepEqual(archive.tables.find(table => table.name === 'routing_submissions').rows[0], { ...conversion });
    const archivedCopy = archive.tables.find(table => table.name === 'workflow_rules').rows.find(row => row.id === copiedWorkflow.id);
    assert.deepEqual({ ...archivedCopy, enabled: copiedWorkflow.enabled, enabled_at: copiedWorkflow.enabled_at }, { ...copiedWorkflow }, 'archive preserves the complete copied configuration with only outbound authority disabled');
    assert.equal(archivedCopy.enabled, 0); assert.equal(archivedCopy.enabled_at, null);
    const archivedFollowUp = archive.tables.find(table => table.name === 'workflow_rules').rows.find(row => row.id === followUpId);
    assert.deepEqual(archivedFollowUp, { ...sourceFollowUp, enabled: 0, enabled_at: null }, 'archive preserves follow-up fields with sending disabled');
    const archivedNoShow = archive.tables.find(table => table.name === 'workflow_rules').rows.find(row => row.id === noShow.id);
    assert.deepEqual(archivedNoShow, { ...noShow, enabled: 0, enabled_at: null }, 'archive retains the no-show trigger and its complete configuration with outbound authority disabled');
    const archivedAudit = archive.tables.find(table => table.name === 'agent_door_audit')?.rows;
    assert.deepEqual(archivedAudit, audit, 'owner export retains every agent audit field in sequence order');
    assert.equal(archive.tables.some(table => table.name === 'routing_capabilities'), false, 'routing replay authority stays local');
    const archivedWorkflow = archive.tables.find(table => table.name === 'workflow_rules').rows.find(row => row.event_type_id === 'event_types-1');
    const archivedSchedule = archive.tables.find(table => table.name === 'report_schedules').rows[0];
    const sourceSchedule = source.db.prepare('SELECT * FROM report_schedules').get();
    assert.equal(sourceSchedule.disabled_at, null, 'export leaves the original schedule active');
    assert.deepEqual(archivedSchedule, { ...sourceSchedule, disabled_at: sourceSchedule.updated_at });
    const archivedRecipient = archive.tables.find(table => table.name === 'report_schedule_recipients').rows[0];
    assert.deepEqual(archivedRecipient, { ...source.db.prepare('SELECT * FROM report_schedule_recipients').get() });
    assert.equal(archivedWorkflow.enabled, 0, 'restored workflow configuration never carries live outbound authority');
    assert.equal(archivedWorkflow.enabled_at, null);
    assert.equal(archivedWorkflow.text, source.db.prepare("SELECT text FROM workflow_rules WHERE event_type_id='event_types-1'").get().text);
    assert.equal(archive.tables.some(table => table.name === 'workflow_dispatches'), false, 'old workflow execution receipts never replay on another installation');
    for (const [table, hashColumn] of [['api_credentials', 'secret_hash'], ['api_oauth_applications', 'client_secret_hash']]) {
      const original = source.db.prepare(`SELECT * FROM ${table}`).get();
      const archived = archive.tables.find(entry => entry.name === table).rows[0];
      assert.equal(archived[hashColumn], null, 'machine authority never enters the archive');
      assert.ok(archived.revoked_at, 'restored machine metadata carries no active authority');
      assert.equal(archived.name, original.name);
      assert.equal(archived.scopes_json, original.scopes_json);
      assert.equal(JSON.stringify(archive).includes(original[hashColumn]), false, 'a stored machine secret hash is absent from every archived field');
    }
    assert.equal(archive.tables.some(table => ['api_request_keys', 'api_rate_windows','api_oauth_codes'].includes(table.name)), false, 'private API response replays, consent codes and rate counters stay local');
    assert.ok(archive.tables.find(table=>table.name==='api_oauth_grants').rows.every(row=>row.revoked_at),'restored delegated consent is historical and cannot revive authority');
    const webhookSubscription = archive.tables.find(table => table.name === 'webhook_subscriptions').rows[0];
    assert.equal(webhookSubscription.secret_ciphertext, null, 'signing authority is absent from the archive');
    assert.equal(webhookSubscription.enabled, 0, 'restored subscriptions require a fresh secret');
    const webhookDelivery = archive.tables.find(table => table.name === 'webhook_deliveries').rows[0];
    assert.equal(webhookDelivery.state, 'failed');
    assert.equal(webhookDelivery.last_error, 'restored_historical_command');
    assert.ok(!archive.tables.some(table=>['payment_products','payment_entitlements','payment_redemptions','payment_entitlement_events'].includes(table.name)),'live entitlement and redemption authority never leave an archive');
    assert.equal(archive.tables.some(table=>table.name==='client_remember_links'),false);
    assert.equal(archive.tables.some(table=>table.name==='poll_vote_tokens'),false);
    assert.equal(archive.tables.some(table=>table.name==='group_waitlist_signup_nonces'),false);
    assert.equal(JSON.stringify(archive).includes('synthetic-dial-waitlist-hash'), false);
    assert.equal(JSON.stringify(archive).includes(poll.token),false);assert.equal(JSON.stringify(archive).includes(poll.hash),false);
    assert.ok(archive.tables.find(t=>t.name==='meeting_polls').rows.every(row=>row.state==='closed'));
    const archivedWaitlist = archive.tables.find(table => table.name === 'group_waitlist_entries').rows;
    const originalWaitlist = source.db.prepare('SELECT * FROM group_waitlist_entries ORDER BY id').all();
    assert.ok(originalWaitlist.some(row => row.state === 'offered'));
    assert.deepEqual(archivedWaitlist, originalWaitlist.map(row => ({ ...row, state: 'closed' })), 'waitlist history preserves every field except closing live offers');
    assert.equal(archive.tables.find(t=>t.name==='meeting_polls').rows[0].booking_id, 'bookings-1');
    assert.ok(archive.tables.find(t=>t.name==='meeting_polls').rows.every(row=>row.reminder_offsets_json==='[120,60]'),'the owner reminder configuration survives as closed history');
    assert.equal(archive.tables.find(t=>t.name==='poll_votes').rows[0].choice,'yes');
    assert.equal(JSON.stringify(archive).includes(remembered.token),false);
    assert.equal(JSON.stringify(archive).includes(remembered.hash),false);
    for (const table of archive.tables) {
      if (table.name === "operator_erasure_subjects") assert.equal(table.rows.length, 0, "unfinished operator erasure cannot be archived");
      else assert.ok(table.rows.length > 0, `${table.name} is populated`);
    }
    const ledger = source.db.prepare('SELECT * FROM oa_invitation_cancellations').all();
    const destination = testPlatform(target.db);
    const orphanedPool = await createArchive(sourcePlatform, undefined, { transformRow: (name, row) => {
      if (name !== 'event_types' || row.id !== poolEventId) return row;
      const pool = JSON.parse(row.round_robin_json);
      pool.hosts[0].hostId = '0'.repeat(26);
      return { ...row, round_robin_json: JSON.stringify(pool) };
    } });
    await assert.rejects(restoreArchive(destination, orphanedPool), /archive-invalid-round-robin/);
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM calendar_free_hosts').get().n, 0, 'invalid pool references leave the destination empty');
    const activeSchedule = await createArchive(sourcePlatform, undefined, {
      transformRow: (name, row) => name === 'report_schedules' ? { ...row, disabled_at: null } : row,
    });
    await assert.rejects(restoreArchive(destination, activeSchedule), /archive-unsafe-state/);
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM report_schedules').get().n, 0);
    const forged = await createArchive(sourcePlatform, undefined, { transformRow: (name, row) => name === 'bookings' ? { ...row, invitee_name_folded: 'attacker supplied unrelated match' } : row });
    await assert.rejects(restoreArchive(destination, forged), /archive-invalid-search-values/);
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM bookings').get().n, 0, 'forged derived search data cannot cross the atomic restore boundary');
    for (const table of ['rer_erasure_operations', 'person_erasure_receipts']) {
      const pending = await createArchive(sourcePlatform, undefined, { transformRow: (name, row) => name === table ? { ...row, completed_at: null } : row });
      await assert.rejects(restoreArchive(destination, pending), /archive-erasure-incomplete/);
      assert.equal(target.db.prepare('SELECT count(*) AS n FROM bookings').get().n, 0, 'unfinished erasure cannot publish through restore');
    }
    source.db.exec("INSERT INTO operator_erasure_subjects VALUES('unfinished-subject')");
    await assert.rejects(createArchive(sourcePlatform), /archive-erasure-incomplete/);
    source.db.exec('DELETE FROM operator_erasure_subjects');
    const changedOwner=await createArchive(sourcePlatform,undefined,{transformRow:(name,row)=>name==='oa_operators'&&row.id==='owner'?{...row,role:'admin'}:row});
    await assert.rejects(restoreArchive(destination,changedOwner),/archive-missing-bootstrap-authority/);
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM bookings').get().n,0,'an archive cannot demote the protected bootstrap owner');
    await restoreArchive(destination, archive);
    const seriesMembers = db => db.prepare('SELECT * FROM booking_series_members ORDER BY series_id, position').all();
    assert.ok(seriesMembers(source.db).length > 0, 'the archive fixture has a weekly series member');
    assert.deepEqual(seriesMembers(target.db), seriesMembers(source.db), 'weekly membership survives Base export and restore');
    for (const table of ['teams', 'team_event_types']) {
      assert.deepEqual(target.db.prepare(`SELECT * FROM ${table}`).all(), source.db.prepare(`SELECT * FROM ${table}`).all(), `${table}: restore keeps handles and assignments`);
    }
    assert.deepEqual(target.db.prepare('SELECT * FROM group_waitlist_entries ORDER BY id').all().map(row => ({ ...row })), archivedWaitlist);
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM active_group_waitlist').get().n, 0, 'restored waitlists cannot reserve or send offers');
    assert.deepEqual({ ...target.db.prepare('SELECT * FROM report_schedules').get() }, archivedSchedule);
    assert.deepEqual({ ...target.db.prepare('SELECT * FROM report_schedule_recipients').get() }, archivedRecipient);
    assert.deepEqual(target.db.prepare("SELECT * FROM routing_submissions WHERE id=?").get(conversion.id), conversion,
      "restore preserves the full submission, source and booking association");
    assert.deepEqual(target.db.prepare('SELECT * FROM site_looks').get(), source.db.prepare('SELECT * FROM site_looks').get());
    assert.deepEqual(destination.objects.get(logoKey), { bytes: logo, contentType: 'image/png' });
    await localeProjectionRestored(source.db, target.db, workflowCopyId);
    await clientProjectionRestored(source.db, target.db, remembered);
    assert.equal(target.db.prepare("SELECT role FROM oa_operators WHERE id='synthetic-dial-archive-admin'").get().role,'admin','native API administrators retain their role without inheriting owner authority');
    const restoredAudit = target.db.prepare("SELECT * FROM agent_door_audit ORDER BY sequence").all().map(row => ({ ...row }));
    assert.deepEqual(restoredAudit, audit, "restore retains agent attribution, decisions, evidence and original sequence");
    console.log(`DATA-001 agent audit round trip: source=${audit.length} archive=${archivedAudit.length} restored=${restoredAudit.length}; order and content equal`);
    for (const [table, hashColumn] of [['api_credentials', 'secret_hash'], ['api_oauth_applications', 'client_secret_hash']]) {
      const restored = target.db.prepare(`SELECT * FROM ${table}`).get();
      assert.equal(restored[hashColumn], null);
      assert.ok(restored.revoked_at, 'an imported machine identity has no live credential');
      assert.equal(restored.name, source.db.prepare(`SELECT name FROM ${table}`).get().name);
    }
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM workflow_rules WHERE enabled=1 OR enabled_at IS NOT NULL').get().n, 0, 'imported workflow configuration requires a fresh owner enable');
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM workflow_dispatches').get().n, 0);
    assert.deepEqual({ ...target.db.prepare('SELECT * FROM workflow_rules WHERE id=?').get(copiedWorkflow.id) }, archivedCopy, 'the copied rule restores disabled with its own identity and configuration');
    assert.deepEqual({ ...target.db.prepare('SELECT * FROM workflow_rules WHERE id=?').get(followUpId) }, archivedFollowUp, 'restore retains every archived follow-up field');
    assert.deepEqual({ ...target.db.prepare('SELECT * FROM workflow_rules WHERE id=?').get(noShow.id) }, archivedNoShow, 'every exported no-show workflow field restores');
    assert.deepEqual({ ...target.db.prepare('SELECT reminder_offset_minutes, enabled, enabled_at FROM workflow_rules WHERE id=?').get(customReminderId) },
      { reminder_offset_minutes: 15, enabled: 0, enabled_at: null }, 'the custom offset restores without outbound authority');
    assert.deepEqual({ ...target.db.prepare('SELECT * FROM delivery_outbox WHERE id=?').get(customDeliveryId) }, archivedDelivery,
      'restore retains every archived run field without replaying the reminder');
    assert.equal(target.db.prepare('SELECT status FROM event_types WHERE id=?').get(workflowCopyId).status, 'draft');
    console.log('PROBE FLOW-001 archive: actual copied workflow through Base export and restore -> independent draft and equivalent configuration, disabled outbound authority and zero execution receipts');
    assert.equal(target.db.prepare("SELECT count(*) AS n FROM webhook_subscriptions WHERE enabled=1 OR secret_ciphertext IS NOT NULL").get().n, 0, 'restore never enables outbound authority');
    assert.equal(target.db.prepare("SELECT count(*) AS n FROM webhook_deliveries WHERE state IN ('pending','sending')").get().n, 0, 'restore never resumes historical webhook commands');
    for (const table of ['routing_forms', 'routing_submissions']) {
      assert.deepEqual(target.db.prepare(`SELECT * FROM ${table}`).all(), source.db.prepare(`SELECT * FROM ${table}`).all(), `restore retains every hosted intake field in ${table}`);
    }
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM routing_capabilities').get().n, 0);
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM client_remember_links').get().n,0,'restoring never recreates saved-details authority');
    assert.equal(target.db.prepare("SELECT count(*) AS n FROM meeting_polls WHERE state='open'").get().n,0,'restored poll configuration cannot schedule more reminders');
    assert.deepEqual({ ...target.db.prepare("SELECT booking_id, booked_candidate_id FROM meeting_polls WHERE id='meeting_polls-1'").get() },
      { booking_id: 'bookings-1', booked_candidate_id: 'poll_candidates-1' }, 'archive retains the winning candidate and booking');
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM poll_vote_tokens').get().n,0,'restored participants have no live voting authority');
    const restoredReminder=target.db.prepare('SELECT state,last_error_code,payload_json FROM delivery_outbox WHERE id=?').get(poll.reminderId);
    assert.equal(restoredReminder.state,'failed','a reminder queued at export never resumes delivery');
    assert.equal(restoredReminder.last_error_code,'restored_historical_command');
    assert.equal(JSON.parse(restoredReminder.payload_json).archiveHistorical,true);
    assert.deepEqual(target.db.prepare('SELECT * FROM oa_invitation_cancellations').all(), ledger);
    assert.deepEqual(target.db.prepare('SELECT * FROM oa_domain_rules').all(), source.db.prepare('SELECT * FROM oa_domain_rules').all());
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM oa_step_up_challenges').get().n, 0);
    assert.deepEqual(await createArchive(destination), archive);
    assert.ok(target.db.prepare("SELECT location_value FROM bookings WHERE location_type='invitee_phone'").all().every(row => row.location_value === phone), 'DATA-006 invitee phone locations round-trip');
    const restoredPhones = target.db.prepare("SELECT value_json FROM booking_answers WHERE question_kind='phone'").all();
    assert.ok(restoredPhones.length > 0 && restoredPhones.every(row => JSON.parse(row.value_json) === phone), 'DATA-006 phone-question answers round-trip');
    assert.ok(target.db.prepare('SELECT value_json FROM booking_answers').all().some(row => row.value_json.includes('Preserve this answer')), 'the original structured-answer redaction fixture is preserved alongside phone answers');
    assert.equal(target.db.prepare('SELECT browser_timezone FROM availability_requests').get().browser_timezone, 'America/Los_Angeles', 'AVAIL-012 request browser zone survives the public archive round trip');
    assert.equal(target.db.prepare('SELECT browser_timezone FROM booking_presentation').get().browser_timezone, 'America/New_York', 'AVAIL-012 booking preserves its independent invitee observation');
    for (const table of ['booking_guests', 'payment_connections', 'event_type_prices', 'booking_payments']) assert.deepEqual(target.db.prepare(`SELECT * FROM ${table}`).all(), source.db.prepare(`SELECT * FROM ${table}`).all(), `PAY-001 ${table} survives the archive round trip`);
    assert.ok(!archive.tables.some(table => ['payment_holds', 'payment_oauth_states'].includes(table.name)), 'PAY-001 live holds and OAuth state never travel');
    for (const table of ['event_type_payment_terms', 'booking_payment_terms', 'booking_card_consents', 'payment_movements', 'payment_settings']) assert.deepEqual(target.db.prepare(`SELECT * FROM ${table}`).all(), source.db.prepare(`SELECT * FROM ${table}`).all(), `PAY-003 ${table} survives the archive round trip`);
    assert.ok(!archive.tables.some(table => table.name === 'payment_link_tokens'), 'PAY-003 balance-link capabilities never travel');
    for(const table of ['payment_processor_facts','accounting_exports'])assert.deepEqual(target.db.prepare(`SELECT * FROM ${table}`).all(),source.db.prepare(`SELECT * FROM ${table}`).all(),`${table} round trips`);
    const notices=target.db.prepare("SELECT * FROM workspace_notice_destinations").get();assert.equal(notices.status,"needs_reconnect");assert.equal(notices.credential_ciphertext,null);assert.ok(target.db.prepare("SELECT state FROM workspace_notice_deliveries").all().every(r=>r.state==="failed"));assert.ok(target.db.prepare("SELECT archive_historical FROM notice_erasure_requests").all().every(r=>r.archive_historical===1));assert.ok(!archive.tables.some(t=>t.name==="notice_oauth_states"));
    const analytics=target.db.prepare('SELECT * FROM analytics_connections').all();
    assert.equal(analytics.length,1);assert.equal(analytics[0].status,'needs_reconnect');assert.equal(analytics[0].credential_ciphertext,null,'advertising credentials never restore');
    const conversions=target.db.prepare('SELECT * FROM analytics_deliveries').all();assert.equal(conversions.length,1);
    assert.equal(conversions[0].state,'failed');assert.equal(conversions[0].archive_historical,1,'restored conversion commands cannot upload again');
    const accounting=target.db.prepare('SELECT * FROM accounting_connections').get();
    assert.equal(accounting.status,'unhealthy');assert.equal(accounting.access_token_ciphertext,null);assert.equal(accounting.refresh_token_ciphertext,null);
    const approvals=archive.tables.find(table=>table.name==='booking_approval_requests');
    assert.ok(approvals.rows.every(row=>row.claim_json===null && row.state!=='pending'),'approval archives are historical and contain no executable claim');
    assert.ok(!archive.tables.some(table=>table.name==='booking_approval_tokens'),'approval request capabilities never travel');
    assert.deepEqual(target.db.prepare('SELECT state,claim_json FROM booking_approval_requests').all().map(row=>[row.state,row.claim_json]),[['expired',null]],'restored pending requests reserve no time and cannot be approved');
    assert.deepEqual(target.db.prepare('SELECT payment_json FROM booking_approval_requests').all(),source.db.prepare('SELECT payment_json FROM booking_approval_requests').all(),'PAY-007 processor history survives without its live claim, hold or capability');
    assert.throws(() => target.db.exec("UPDATE oa_operators SET status='active' WHERE id='zz-cancelled'"), /invitation_required/);
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM rer_mail_development_outbox').get().n, 0);
    await groupSeatArchiveJourney();
    // Future clipboard storage must be classified from its eventual migration,
    // never pre-authorized through a wildcard or guessed table name.
    target.db.exec('CREATE TABLE unclassified_future_data(id TEXT)');
    await assert.rejects(createArchive(destination), /unclassified-schema/);
  } finally { source.db.close(); target.db.close(); }
});

contract('OPER-002', 'restored Dial identities retain setup and cancellation guards through fresh local mail, reissue, cancellation and acceptance', async () => {
  const source = await fixture(); const target = await schemaModel();
  try {
    const destination = testPlatform(target.db);
    await restoreArchive(destination, await createArchive(testPlatform(source.db)));
    const service = await operators(destination.binding);
    const bootstrap = target.db.prepare('SELECT * FROM oa_bootstrap').all();
    const setup = target.db.prepare('SELECT * FROM operator_setup_identity').all();
    assert.ok(setup[0].onboarding_completed_at, 'restored first-run completion survives provider health redaction');
    const identity = target.db.prepare("SELECT id,email,created_at FROM oa_operators WHERE id='zz-cancelled'").get();
    const ledger = target.db.prepare('SELECT * FROM oa_invitation_cancellations').all();
    assert.equal((await service.handle(request('/auth/bootstrap', { token: runtime.SETUP_TOKEN, displayName: 'Second owner' }))).status, 409);
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM oa_sessions').get().n, 0);
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM oa_tokens').get().n, 0);
    await service.requestMagicLink(request('/api/auth/magic-links', {}), 'cancelled@example.test');
    assert.equal((await captures(destination.binding)).length, 0);
    await service.requestMagicLink(request('/api/auth/magic-links', {}), 'owner@example.test');
    const firstMail = (await captures(destination.binding))[0].message;
    assert.equal(firstMail.subject, 'Your sign-in link for Dial');
    assert.match(firstMail.html, /background:#1d1c1a;color:#ffffff/);
    const signedIn = await service.handle(request('/auth/confirm', { token: token(firstMail) }));
    assert.equal(signedIn.status, 303);
    const cookie = signedIn.headers.get('set-cookie').split(';')[0];
    const actor = request('/api/app/operators', {}, cookie);
    assert.equal((await service.authenticate(actor)).id, 'owner');
    assert.deepEqual(target.db.prepare('SELECT * FROM oa_invitation_cancellations').all(), ledger);
    await assert.rejects(service.auth.setOperatorStatus(actor, identity.id, 'active'), error => error.code === 'invitation_required');
    await assert.rejects(service.auth.setOperatorStatus(actor, 'owner', 'inactive'), error => error.code === 'last_owner');
    const input = { email: identity.email, displayName: 'Reinvited', role: 'owner', returnTo: '/app' };
    const retired = [];
    for (let cycle = 0; cycle < 2; cycle++) {
      await service.auth.invite(actor, input);
      const message = (await captures(destination.binding)).find(row => row.message.to.includes(identity.email)).message;
      retired.push(token(message));
      assert.equal(message.subject, "You're invited to Dial");
      assert.match(message.html, /background:#1d1c1a;color:#ffffff/);
      assert.deepEqual(target.db.prepare('SELECT id,email,created_at FROM oa_operators WHERE id=?').get(identity.id), identity);
      assert.equal(target.db.prepare('SELECT status FROM oa_operators WHERE id=?').get(identity.id).status, 'invited');
      assert.equal(target.db.prepare('SELECT count(*) AS n FROM oa_invitation_cancellations').get().n, 1);
      await assert.rejects(service.auth.setOperatorStatus(actor, identity.id, 'active'), error => error.code === 'invitation_required');
      if (cycle === 0) {
        await service.auth.cancelInvitation(actor, identity.id);
        assert.equal((await service.handle(request('/auth/confirm', { token: retired[0] }))).status, 400);
      }
    }
    const preview = await service.handle(request(`/auth/confirm?token=${retired[1]}`));
    assert.equal(preview.status, 200); assert.equal(preview.headers.get('set-cookie'), null);
    const accepted = await service.handle(request('/auth/confirm', { token: retired[1] }));
    assert.equal(accepted.status, 303);
    assert.equal(target.db.prepare('SELECT status FROM oa_operators WHERE id=?').get(identity.id).status, 'active');
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM oa_invitation_cancellations').get().n, 0);
    for (const old of retired) assert.equal((await service.handle(request('/auth/confirm', { token: old }))).status, 400);
    const newActor = request('/api/app/operators', {}, accepted.headers.get('set-cookie').split(';')[0]);
    await assert.rejects(service.auth.setOperatorStatus(newActor, 'owner', 'inactive'), error => error.status === 403);
    assert.deepEqual(target.db.prepare('SELECT * FROM oa_bootstrap').all(), bootstrap);
    assert.deepEqual(target.db.prepare('SELECT * FROM operator_setup_identity').all(), setup);
    assert.equal(target.db.prepare("SELECT count(*) AS n FROM oa_operators WHERE email='second@example.test'").get().n, 0);
    const messages = await captures(destination.binding);
    assert.equal(messages.length, 3);
    const credentials = messages.map(row => token(row.message));
    target.db.prepare('UPDATE host_profiles SET biography=?').run(`Preserved biography ${credentials.join(' ')}`);
    const archive = await createArchive(destination);
    assert.ok(!archive.tables.some(table => table.name === 'rer_mail_development_outbox'));
    for (const credential of credentials) assert.ok(!JSON.stringify(archive).includes(credential), 'captured credentials cannot escape through authored fields');
    assert.match(archive.tables.find(table => table.name === 'host_profiles').rows[0].biography, /Preserved biography/);
  } finally { source.db.close(); target.db.close(); }
});

contract('OPER-005', 'whole-install transfer preserves unfinished first-run state as unfinished', async () => {
  const source = await fixture(); const target = await schemaModel();
  try {
    source.db.exec("UPDATE operator_setup_identity SET onboarding_completed_at=NULL");
    const archive = await createArchive(testPlatform(source.db));
    const destination = testPlatform(target.db);
    await restoreArchive(destination, archive);
    assert.equal(target.db.prepare("SELECT onboarding_completed_at FROM operator_setup_identity").get().onboarding_completed_at, null);
    assert.deepEqual(await createArchive(destination), archive);
    assert.equal(target.db.prepare('SELECT browser_timezone FROM availability_requests').get().browser_timezone, 'America/Los_Angeles', 'AVAIL-012 request browser zone survives the public archive round trip');
    assert.equal(target.db.prepare('SELECT browser_timezone FROM booking_presentation').get().browser_timezone, 'America/New_York', 'AVAIL-012 booking preserves its independent invitee observation');
  } finally { source.db.close(); target.db.close(); }
});

contract(['TEAM-001', 'DATA-001'], 'portable archives preserve a calendar-free host, their hours and booking ownership', async () => {
  const source = await fixture(), target = await schemaModel();
  try {
    source.db.exec(`
      UPDATE event_types SET calendar_free_host_id='calendar_free_hosts-1', location_type='fixed_link';
      UPDATE bookings SET calendar_free_host_id='calendar_free_hosts-1', calendar_required=0,
        host_timezone='America/Los_Angeles', location_type='fixed_link';
    `);
    const archive = await createArchive(testPlatform(source.db));
    const destination = testPlatform(target.db);
    await restoreArchive(destination, archive);
    assert.deepEqual(await createArchive(destination), archive);
    const projection = `SELECT h.*, s.windows_json, e.id AS eventId, b.id AS bookingId
      FROM calendar_free_hosts h JOIN availability_schedules s ON s.id=h.schedule_id
      JOIN event_schedule_bindings es ON es.schedule_id=s.id JOIN event_types e ON e.id=es.event_type_id
      JOIN bookings b ON b.calendar_free_host_id=h.id AND b.event_type_id=e.id
      WHERE e.calendar_free_host_id=h.id`;
    const restored = target.db.prepare(projection).get();
    assert.ok(restored);
    assert.deepEqual(restored, source.db.prepare(projection).get());
    assert.equal(restored.handle, 'west-coast');
    assert.equal(restored.timezone, 'America/Los_Angeles');
    assert.deepEqual(JSON.parse(restored.windows_json), [{ weekday: 1, startMinute: 540, endMinute: 600 }]);
    assert.throws(() => target.db.exec("UPDATE bookings SET calendar_free_host_id='unknown-host'"), /calendar_free_host_missing/);
    assert.throws(() => target.db.exec("DELETE FROM calendar_free_hosts"), /calendar_free_host_in_use/);
    const invalid = structuredClone(archive);
    invalid.tables.find(table => table.name === 'event_types').rows[0].calendar_free_host_id = 'unknown-host';
    assert.throws(() => validateRows(invalid, target), /archive-invalid-references/);
    const duplicate = structuredClone(archive);
    duplicate.tables.find(table => table.name === 'calendar_free_hosts').rows[0].handle = 'host';
    assert.throws(() => validateRows(duplicate, target), /archive-invalid-host-handles/);
  } finally { source.db.close(); target.db.close(); }
});
