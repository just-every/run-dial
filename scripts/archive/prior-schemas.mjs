import { DatabaseSync } from 'node:sqlite';
import { policy as portabilityPolicy, schemaIdentity } from '@runeditrun/rer/modules/portability/catalogue';
import { applicationCatalog, catalogQuery } from './catalog.mjs';
import { migrationFiles } from './schema.mjs';
import { creditTables, exported } from './policy.mjs';

// A backup made before Dial's latest migrations restores through Base's
// acceptedSchemas. Each later migration states here exactly what it does to a
// row that already existed, so a restored row ends as that migration leaves it.
// A later migration without an entry ends acceptance: older backups refuse.
const json = new DatabaseSync(':memory:');
const confirmation = json.prepare("SELECT CASE WHEN json_type(?1, '$.inviteeConfirmationEnabled') IS NULL THEN json_set(?1, '$.inviteeConfirmationEnabled', json('true')) ELSE ?1 END AS templates_json");
const invitation = json.prepare("SELECT CASE WHEN json_type(?1, '$.invitationManageLinkEnabled') IS NULL THEN json_set(?1, '$.invitationManageLinkEnabled', json('true')) ELSE ?1 END AS templates_json");
export const rowUpgrades = {
  // Only lets the host book on an event open for requests only: no row changes.
  'core/0120_agreed_bookings.sql': (_table, row) => row,
  // Every older client had an address, and none had asked for no reminders.
  'core/0119_clients_without_address.sql': (table, row) => table === 'client_profiles' ? { ...row, reminders_off_at: null } : row,
  // Every amount before currencies was in US dollars.
  'core/0118_payment_currency.sql': (table, row) => ['payment_settings', 'booking_payment_terms', 'payment_products', 'payment_entitlements'].includes(table) ? { ...row, currency: 'usd' }
    : table === 'anonymized_audit' ? { ...row, currency: null } : row,
  // Only adds a table: before it, Dial was connected to no tool that keeps deals.
  'core/0117_sales_connection.sql': (_table, row) => row,
  // Only adds a table: Dial fills it again from the blocked addresses that travel beside it.
  'core/0116_letter_stops.sql': (_table, row) => row,
  // Only adds a table: before it, no desk payment could be written down.
  'core/0115_desk_money.sql': (_table, row) => row,
  // Only adds a table: before it, no owner had given a lasting yes.
  'core/0114_agent_standing_approvals.sql': (_table, row) => row,
  // Nobody named the message behind an older booking or change.
  'core/0113_booking_messages.sql': (table, row) => table === 'booking_history' ? { ...row, message_json: null } : row,
  // Nobody had recorded an address for an added person; NULL sends them no mail.
  'core/0112_person_notice_email.sql': (table, row) => table === 'api_hosts' ? { ...row, notice_email: null } : row,
  // An older profile never stated a country; NULL leaves phone numbers to its time zone.
  'core/0111_business_country.sql': (table, row) => table === 'host_profiles' ? { ...row, country: null } : row,
  // Everything in an earlier archive is the first person's; its API host partitions and teams have no page.
  'core/0110_people.sql': (table, row) => table === 'api_hosts' ? { ...row, handle: null, name: null, title: null, biography: null, timezone: null, focus_areas_json: '[]', social_proof_json: '[]', removed_at: null }
    : table === 'availability_schedules' ? { ...row, host_id: null, host_default: 0 }
    : table === 'teams' ? { ...row, handle: null, slug: null, page_title: null, page_description: null } : row,
  // Approvals and reviews are installation-local and never archived.
  'core/0108_agent_saved_authority.sql': (_table, row) => row,
  // Existing applications have no authority to supply opportunity associations.
  'core/0107_booking_opportunities.sql': (table, row) => table === 'api_oauth_applications' ? { ...row, opportunity_installation_id: null } : row,
  // These migrations change only installation-local data and add empty denial tables.
  'core/0106_agent_approval_erasure.sql': (_table, row) => row,
  'core/0105_base_agent_authority.sql': (_table, row) => row,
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

/** Each earlier schema whose later migrations all declare their row upgrade: its
 * Base schema identity under `policy`, the schema proofs that Dial's export of
 * each migration set with that schema carries (the same files and hashes, and the
 * catalog they create), and the composed row upgrade. Sets that differ only by
 * data-only migrations share one identity, and Base picks the upgrade by identity
 * before it reads the proof, so the group upgrades from its earliest set: a
 * data-only migration's entry leaves a row it already migrated unchanged (as the
 * guarded json_set of 0063 and 0064 does). A set whose schema matches the current
 * one (later migrations changed only data) is left to Base's own migration placement.
 * A backup made before credits could travel left their tables out, so each set that
 * had them is read a second time without them, the current set included.
 * The history runs once: each schema is read as its last migration lands, because
 * an import holds its database open while this works. */
export async function priorSchemas(policy) {
  const files = await migrationFiles(), result = new Map(), config = portabilityPolicy(policy);
  const withoutCredits = portabilityPolicy({ ...policy, excludeTables: [...policy.excludeTables, ...creditTables] });
  let first = files.length;
  while (first > 1 && Object.hasOwn(rowUpgrades, files[first - 1].file)) first--;
  const stages = [], db = new DatabaseSync(':memory:');
  const reader = { prepare: sql => { const query = db.prepare(sql); let values = []; return { bind(...args) { values = args; return this; }, async all() { return { results: query.all(...values) }; } }; } };
  try {
    for (const [index, { sql }] of files.entries()) {
      db.exec(sql);
      if (index + 1 < first) continue;
      const catalog = applicationCatalog(db.prepare(catalogQuery).all()), schema = await schemaIdentity(reader, config);
      const without = catalog.some(entry => creditTables.includes(entry.name)) ? await schemaIdentity(reader, withoutCredits) : schema;
      stages[index + 1] = { schema, without, catalog };
    }
  } finally { db.close(); }
  const current = stages[files.length].schema;
  for (let k = files.length; k >= first; k--) {
    const earlier = files.slice(0, k), later = files.slice(k).map(m => rowUpgrades[m.file]);
    const { schema, without, catalog } = stages[k];
    const proof = JSON.stringify({ migrations: earlier.map(({ file, sha256 }) => ({ file, sha256 })), catalog });
    const upgradeRow = (table, row) => later.reduce((value, upgrade) => upgrade(table, value), row);
    for (const identity of new Set([schema, without])) {
      if (identity === current) continue;
      const missing = exported.filter(name => !catalog.some(entry => entry.type === 'table' && entry.name === name));
      const emptyTables = identity === schema ? missing : [...new Set([...missing, ...creditTables])];
      const group = result.get(identity);
      if (group) Object.assign(group, { proofs: [...group.proofs, proof], upgradeRow });
      else result.set(identity, { identity, proofs: [proof], upgradeRow, emptyTables });
    }
  }
  return [...result.values()];
}
