import { DatabaseSync } from 'node:sqlite';
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history';
import { applicationCatalog, catalogQuery } from './catalog.mjs';
import { migrationFiles } from './schema.mjs';
import { exported } from './policy.mjs';

// A backup made before Dial's latest migrations restores through Base's
// acceptedSchemas. Each later migration states here exactly what it does to a
// row that already existed, so a restored row ends as that migration leaves it.
// A later migration without an entry ends acceptance: older backups refuse.
const json = new DatabaseSync(':memory:');
const confirmation = json.prepare("SELECT CASE WHEN json_type(?1, '$.inviteeConfirmationEnabled') IS NULL THEN json_set(?1, '$.inviteeConfirmationEnabled', json('true')) ELSE ?1 END AS templates_json");
const invitation = json.prepare("SELECT CASE WHEN json_type(?1, '$.invitationManageLinkEnabled') IS NULL THEN json_set(?1, '$.invitationManageLinkEnabled', json('true')) ELSE ?1 END AS templates_json");
export const rowUpgrades = {
  // Existing workflows remain independent, and older archives have no managed assignments.
  'core/0125_managed_event_templates.sql': (table, row) => table === 'workflow_rules' ? { ...row, managed_source_rule_id: null } : row,
  'core/0124_round_robin.sql': (table, row) => table === 'event_types' ? { ...row, round_robin_json: null, round_robin_sequence: 0 } : table === 'bookings' ? { ...row, round_robin_public_host_id: null } : row,
  // The history index changes no archived row or field.
  'core/0123_booking_invitee_history.sql': (_table, row) => row,
  'core/0122_routed_webhook_host_authority.sql': (_table, row) => row,
  // Ownership views and webhook guards preserve existing archive rows.
  'core/0121_calendar_free_host_authority.sql': (_table, row) => row,
  'core/0120_calendar_free_hosts.sql': (table, row) => ['event_types', 'bookings'].includes(table) ? { ...row, calendar_free_host_id: null } : row,
  'core/0119_booking_answer_privacy.sql': (table, row) => table === 'booking_answers' ? { ...row, private_at_collection: null } : row,
  // An old matched submission has no reliable conversion outcome or source.
  'core/0118_routing_conversion.sql': (table, row) => table === 'routing_submissions'
    ? { ...row, conversion_tracked: 0, source: null, booked_at: null, booking_id: null } : row,
  // Routing handoff authority is installation-local. Archived rows retain their original shape.
  'core/0117_routing_booking_handoff.sql': (_table, row) => row,
  'core/0116_booking_preferences.sql': (table, row) => table === 'bookings' ? { ...row, invitee_language: 'en', invitee_time_format: '12' } : row,
  'core/0115_availability_request_offers.sql': (table, row) => table === 'booking_links' ? { ...row, availability_request_id: null } : row,
  'core/0114_poll_booking.sql': (table, row) => table === 'meeting_polls' ? { ...row, booked_candidate_id: null, booking_id: null } : row,
  "core/0113_custom_booking_reminders.sql": (table, row) => table === "workflow_rules" ? { ...row, reminder_offset_minutes: null } : row,
  // Report schedules and selections start empty in earlier archives.
  'core/0112_scheduled_reports.sql': (_table, row) => row,
  'core/0111_no_show_rebooking.sql': (table, row) => table === 'workflow_rules' ? { ...row, trigger_kind: 'booking-created' } : row,
  'core/0110_group_waitlist_signup_nonces.sql': (_table, row) => row,
  'core/0109_group_waitlist_reservations.sql': (_table, row) => row,
  'core/0108_group_waitlists.sql': (table, row) => table === 'event_types' ? { ...row, group_waitlist_enabled: 0 } : row,
  // Existing workflows keep their booking-created trigger after restoration.
  'core/0107_workflow_follow_ups.sql': (table, row) => table === 'workflow_rules' ? { ...row, delay_minutes: null, requires_attendance: 0 } : row,
  'core/0106_team_booking_pages.sql': (table, row) => table === 'teams' ? { ...row, handle: null } : row,
  // Existing bookings remain individual appointments. The new membership table starts empty.
  'core/0105_weekly_booking_series.sql': (_table, row) => row,
  // Older events retain the same English confirmation after restoration.
  'core/0104_confirmation_language.sql': (table, row) => table === 'event_types' ? { ...row, confirmation_language: 'en' } : row,
  // Poll reminder configuration starts disabled on every existing poll.
  'core/0103_poll_reminders.sql': (table,row) => table==='meeting_polls'?{...row,reminder_offsets_json:'[]'}:row,
  // Existing event types remain ordinary appointments after a capacity upgrade.
  'core/0102_group_seat_capacity.sql': (table, row) => table === 'event_types' ? { ...row, group_capacity: null } : row,
  'core/0094_coupon_issuance_receipts.sql': (table,row) => table==='payment_products'?{...row,issuance_key_hash:null}:row,
  // Existing credits keep their previous meaning; no historical coupon or discount is invented.
  'core/0093_payment_coupons.sql': (table,row) => ['payment_products','payment_entitlements'].includes(table)?{...row,is_coupon:0}:table==='payment_redemptions'?{...row,discount_cents:0}:row,
  'core/0095_api_consent.sql': (table,row) => table==='api_oauth_applications'?{...row,grant_type:'client_credentials',redirect_uri:null}:table==='api_credentials'?{...row,oauth_grant_id:null}:row,
  'core/0096_api_authority_cleanup.sql': (_table,row)=>row,
  'core/0097_api_authority_revocation.sql': (_table,row)=>row,
  'core/0098_booking_webhook_hosts.sql': (_table,row)=>row,
  // Authored workflow configuration starts empty in earlier archives.
  'core/0092_workflows.sql': (_table, row) => row,
  // Credential metadata and replay tables are additive and start empty in earlier archives.
  'core/0090_api_credentials.sql': (_table, row) => row,
  'core/0091_public_api.sql': (_table, row) => row,
  // Installation-local Business/agent stores start empty and never alter an archived product row.
  'core/0099_business_settings.sql': (_table, row) => row,
  'core/0100_business_people.sql': (_table, row) => row,
  'core/0101_agent_door.sql': (_table, row) => row,
  // Relationship cleanup triggers do not change any existing archived row.
  'core/0089_event_type_webhook_cleanup.sql': (_table, row) => row,
  'core/0087_webhook_sources.sql': (_table,row) => row,
  'core/0088_webhooks.sql': (_table,row) => row,
  // The role boundary changes triggers only; existing archived rows are unchanged.
  'core/0086_import_role_boundary.sql': (_table, row) => row,
  // Analytics tables are additive and start empty in earlier archives.
  'core/0085_analytics.sql': (_table, row) => row,
  // CAL-010 widens the supported provider constraint while preserving existing connection values.
  'core/0084_microsoft_calendar.sql': (_table,row) => row,
  // PAY-004 adds new empty catalog, purchaser balance, redemption and replay tables.
  'core/0083_payment_entitlements.sql': (_table,row) => row,
  // A schedule existed before any was yours; transfer.mjs replays the update's choice after the restore (your-hours.mjs).
  'core/0081_your_hours.sql': (table,row) => table==='availability_schedules'?{...row,is_default:0}:row,
  'core/0078_meeting_polls.sql': (_table,row) => row,
  'core/0077_client_records.sql': (_table,row) => row,
  'core/0080_workspace_notices.sql': (_table,row) => row,
  // BRAND-001: the site look's table starts empty; an older backup has no website read.
  'core/0082_site_look.sql': (_table,row) => row,
  'core/0079_payment_reconciliation.sql': (_table,row) => row,
  'core/0076_processor_erasure_requests.sql': (_table,row) => row,
  'core/0075_paid_approval.sql': (table,row) => table==='booking_approval_requests'?{...row,payment_json:null}:row,
  'core/0074_payment_erasure.sql': (table,row) => table==='payment_movements'?{...row,stripe_customer_id:null,stripe_customer_observed:0}:table==='person_erasure_receipts'?{...row,stripe_sessions_retained:null}:table==='anonymized_audit'?{...row,reason:null}:row,
  'core/0073_booking_approval_requests.sql': (table,row) => table==='event_types'?{...row,approval_required:0,approval_window_hours:24}:row,
  'core/0072_invitee_guests.sql': (table,row) => ['event_types','bookings'].includes(table) ? {...row,guest_limit:0} : row,
  // D7: an older erasure receipt never counted the payer's Stripe customers; NULL says so.
  'core/0071_erasure_stripe_customers.sql': (table, row) => table === 'person_erasure_receipts' ? { ...row, stripe_customers_retained: null } : row,
  // PAY-005: tax starts off; existing payments, terms and movements carry no tax and no invoice.
  'core/0070_sales_tax_receipts_invoices.sql': (table, row) => ['booking_payments', 'booking_payment_terms'].includes(table) ? { ...row, tax_cents: 0, tax_summary: null }
    : table === 'payment_movements' ? { ...row, tax_cents: 0, tax_summary: null, invoice_id: null, invoice_number: null, invoice_url: null } : row,
  // Additive PAY-003 tables start empty. An existing payment was the full price; older audit and erasure-receipt
  // rows carry no amount, Stripe reference or saved-card counts.
  'core/0069_deposits_refunds_fees.sql': (table, row) => table === 'booking_payments' ? { ...row, kind: 'payment' }
    : table === 'anonymized_audit' ? { ...row, amount_cents: null, processor_ref: null }
    : table === 'person_erasure_receipts' ? { ...row, saved_cards_detached: null, saved_card_failures: null } : row,
  // Additive payment tables start empty; an older backup has no prices, connection or payments.
  'core/0068_stripe_payments.sql': (_table, row) => row,
  // Historical requests have no invitee browser observation; do not infer one.
  'core/0067_request_browser_timezone.sql': (table, row) => table === 'availability_requests' ? { ...row, browser_timezone: null } : row,
  // Additive history starts empty; an older backup cannot supply past transitions.
  'core/0066_calendar_connection_health_changes.sql': (_table, row) => row,
  'core/0065_invitation_rotation_audit.sql': (_table, row) => row,
  'core/0064_invitation_manage_link.sql': (table, row) => ['event_correspondence', 'booking_correspondence'].includes(table)
    ? { ...row, templates_json: invitation.get(row.templates_json).templates_json } : row,
  // ALTER TABLE ADD COLUMN without a default: existing links hold NULL.
  'core/0062_offered_times.sql': (table, row) => table === 'booking_links' ? { ...row, offered_slots_json: null, hold_until: null } : row,
  // The same json_set the migration runs on correspondence saved before the switch.
  'core/0063_invitee_confirmation.sql': (table, row) => ['event_correspondence', 'booking_correspondence'].includes(table)
    ? { ...row, templates_json: confirmation.get(row.templates_json).templates_json } : row,
};

/** The matching earlier schema whose later migrations all declare a row upgrade: its
 * Base schema identity under `policy`, the schema proofs that Dial's export of
 * each migration set with that schema carries (the same files and hashes, and the
 * catalog they create), and the composed row upgrade. Sets that differ only by
 * data-only migrations share one identity, and Base picks the upgrade by identity
 * before it reads the proof, so the group upgrades from its earliest set: a
 * data-only migration's entry leaves a row it already migrated unchanged (as the
 * guarded json_set of 0063 and 0064 does). A set whose schema matches the current
 * one (later migrations changed only data) is left to Base's own migration placement. */
export async function priorSchemas(policy, incoming) {
  const files = await migrationFiles();
  const replay = migrationReplay(files.map(m => ({ name: m.file, statements: [m.sql], sha256: m.sha256 })), policy);
  const objectCount = Array.isArray(incoming.schemaObjects) ? incoming.schemaObjects.length : undefined;
  let earliest = files.length;
  while (earliest > 1 && Object.hasOwn(rowUpgrades, files[earliest - 1].file)) earliest--;
  if (earliest === files.length) return [];
  const db = new DatabaseSync(':memory:');
  let matched;
  try {
    for (const { sql } of files.slice(0, earliest)) db.exec(sql);
    for (let size = earliest; size < files.length; size++) {
      if (size > earliest) db.exec(files[size - 1].sql);
      // Base identities include every non-internal index, view and trigger.
      // Only prefixes with the archive's inventory size need a full identity check.
      if (objectCount !== undefined && db.prepare(`SELECT count(*) AS count FROM sqlite_master
        WHERE sql IS NOT NULL AND type IN ('index','view','trigger')
          AND substr(lower(name),1,7) <> 'sqlite_' AND substr(lower(name),1,4) <> '_cf_'`).get().count !== objectCount) continue;
      const earlier = files.slice(0, size);
      const schema = await replay.schemaAfter(earlier.map(m => m.file));
      if (schema !== incoming.schema) continue;
      const catalog = applicationCatalog(db.prepare(catalogQuery).all());
      const proof = JSON.stringify({ migrations: earlier.map(({ file, sha256 }) => ({ file, sha256 })), catalog });
      if (matched) {
        matched.proofs.push(proof);
        continue;
      }
      const later = files.slice(size).map(m => rowUpgrades[m.file]);
      const emptyTables = exported.filter(name => !catalog.some(entry => entry.type === 'table' && entry.name === name));
      const upgradeRow = (table, row) => later.reduce((value, upgrade) => upgrade(table, value), row);
      matched = { identity: schema, proofs: [proof], upgradeRow, emptyTables };
    }
  } finally { db.close(); }
  return matched ? [matched] : [];
}
