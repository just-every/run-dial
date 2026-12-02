import type { FirstRunContent } from "@runeditrun/rer/modules/first-run";
import { BaseMailSender } from "../platform/mail/base-mail";
import { suppressesMail } from "../platform/mail/development";
import { ProviderFailure } from "../platform/calendar";
import { createId, nowIso } from "../shared/ids";
import { parseRuntimeEnvironment } from "../shared/runtime-env";
import { localRuntimeBindings } from "../shared/local-runtime-bindings";
import type { AppBindings } from "./bindings";
import { materializeSchedule } from "../features/availability/named-schedules";
import { defaultEventTypeInput } from "../features/event-types/defaults";
import { ownerClaimedSql } from "../features/host-setup/repository";
import { withApplication } from "../features/portability/admission";
import { firstContentInput } from "./first-content-input";

const isBlank = `NOT EXISTS (SELECT 1 FROM dial_first_content)
  AND NOT EXISTS (SELECT 1 FROM host_profiles)
  AND NOT EXISTS (SELECT 1 FROM event_types)
  AND NOT EXISTS (SELECT 1 FROM availability_schedules)
  AND NOT EXISTS (SELECT 1 FROM calendar_connections)
  AND NOT EXISTS (SELECT 1 FROM operator_setup_identity WHERE onboarding_completed_at IS NOT NULL)`;

export async function applyFirstContent(env: AppBindings, content: FirstRunContent) {
  const db = env.DB;
  if (!await db.prepare(`SELECT 1 WHERE ${isBlank}`).first()) return;
  await withApplication(db, async () => {
    const { profile, windows, hasHours, location, events } = firstContentInput(content);
    const published = events.length > 0 && await canPublishWithoutNetwork(env);
    const timestamp = nowIso();
    const receiptId = createId();
    const profileId = createId();
    const scheduleId = createId();
    const defaults = defaultEventTypeInput();
    const rows = events.map(event => ({ ...event, id: createId() }));
    // The receipt reserves the empty install and audits the exact batch. Other
    // first requests, including requests with different answers, cannot win twice.
    await db.batch([
      db.prepare(`INSERT INTO dial_first_content (id,singleton_key,profile_id,event_count,published_count,created_at,updated_at)
        SELECT ?,'default',?,?,?,?,? WHERE ${isBlank}`).bind(receiptId, profileId, rows.length, published ? rows.length : 0, timestamp, timestamp),
      db.prepare(`INSERT INTO host_profiles (id,singleton_key,handle,name,title,biography,timezone,created_at,updated_at)
        SELECT profile_id,'default',?,?,'Appointments',?,?,?,? FROM dial_first_content WHERE id=?`)
        .bind(profile.handle, profile.name, profile.biography, profile.timezone, timestamp, timestamp, receiptId),
      db.prepare(`INSERT INTO event_types (id,status,slug,title,description,duration_minutes,color,location_type,location_label,location_value,listed,alternative_requests_enabled,request_only,created_at,updated_at)
        SELECT json_extract(e.value,'$.id'),?,json_extract(e.value,'$.slug'),json_extract(e.value,'$.title'),
          json_extract(e.value,'$.description'),json_extract(e.value,'$.duration'),?,?,?,?,1,1,json_extract(e.value,'$.requestOnly'),?,?
        FROM dial_first_content c,json_each(?) e WHERE c.id=?`)
        .bind(published ? "published" : "draft", defaults.color, location.type, location.label, location.value, timestamp, timestamp, JSON.stringify(rows), receiptId),
      ...(hasHours ? [
        db.prepare(`INSERT INTO availability_schedules (id,name,windows_json,is_default,created_at,updated_at)
          SELECT ?,'Your hours',?,1,?,? FROM dial_first_content WHERE id=?`)
          .bind(scheduleId, JSON.stringify(windows), timestamp, timestamp, receiptId),
        db.prepare(`INSERT INTO event_schedule_bindings (event_type_id,schedule_id,created_at,updated_at)
          SELECT json_extract(e.value,'$.id'),?,?,? FROM dial_first_content c,json_each(?) e WHERE c.id=?`)
          .bind(scheduleId, timestamp, timestamp, JSON.stringify(rows), receiptId),
        ...materializeSchedule(db, scheduleId, timestamp),
      ] : []),
    ]);
  });
}

async function canPublishWithoutNetwork(env: AppBindings) {
  const runtime = parseRuntimeEnvironment(localRuntimeBindings(env));
  if (!suppressesMail(runtime) && runtime.MAIL_PROVIDER !== "rer") return false;
  // Loopback mail and the managed relay have an existing local readiness
  // check. A provider that requires an HTTP probe stays on the manual path.
  if (!runtime.MAIL_FROM) return false;
  try {
    await new BaseMailSender(env.DB, runtime).checkConnection();
    return true;
  } catch (error) {
    if (error instanceof ProviderFailure) return false;
    throw error;
  }
}

/** Use the canonical booking page while the seeded install has a listed event. */
export async function firstContentHome(request: Request, db: D1Database) {
  if (!["GET", "HEAD"].includes(request.method) || new URL(request.url).pathname !== "/") return null;
  const profile = await db.prepare(`SELECT p.handle FROM dial_first_content c JOIN host_profiles p ON p.id=c.profile_id
    WHERE ${ownerClaimedSql} AND EXISTS (SELECT 1 FROM event_types WHERE status='published' AND listed=1)`).first<{ handle: string }>();
  return profile ? new Response(null, { status: 302, headers: { Location: `/book/${encodeURIComponent(profile.handle)}`, "Cache-Control": "no-store" } }) : null;
}
