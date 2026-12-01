import { createId, nowIso } from "../../shared/ids";
import type { FollowUpSettings } from "../../shared/follow-up-settings";

const defaultFollowUpSettings: FollowUpSettings = {
  enabled: false,
  delayMinutes: 60,
  requiresAttendance: false,
  subject: "Thanks for meeting with me",
  text: "Thanks for taking the time to meet with me.",
};

type SettingsRow = Omit<FollowUpSettings, "enabled" | "requiresAttendance"> & {
  enabled: number | null;
  requiresAttendance: number;
};
const settingsColumns = "enabled, delay_minutes AS delayMinutes, requires_attendance AS requiresAttendance, subject, text";

function settingsView(row: SettingsRow | null) {
  if (!row) return undefined;
  if (row.enabled === null) return defaultFollowUpSettings;
  return { ...row, enabled: row.enabled === 1, requiresAttendance: row.requiresAttendance === 1 };
}

export async function readFollowUp(db: D1Database, eventId: string) {
  const row = await db.prepare(`SELECT ${settingsColumns} FROM event_types e
    LEFT JOIN workflow_rules r ON r.event_type_id=e.id AND r.delay_minutes IS NOT NULL AND r.removed_at IS NULL
    WHERE e.id=?`).bind(eventId).first<SettingsRow>();
  return settingsView(row);
}

export async function saveFollowUp(db: D1Database, eventId: string, operatorId: string, input: FollowUpSettings) {
  const timestamp = nowIso();
  const row = await db.prepare(`INSERT INTO workflow_rules
    (id, name, event_type_id, operator_id, enabled, enabled_at, delay_minutes, requires_attendance, subject, text, created_at, updated_at)
    SELECT ?, 'Post-meeting follow-up', e.id, owner.id, ?, ?, ?, ?, ?, ?, ?, ?
    FROM event_types e JOIN oa_operators owner ON owner.id=? AND owner.status='active' AND owner.role='owner'
    WHERE e.id=?
    ON CONFLICT(event_type_id) WHERE delay_minutes IS NOT NULL AND removed_at IS NULL DO UPDATE SET
      operator_id=excluded.operator_id, enabled=excluded.enabled,
      enabled_at=CASE WHEN workflow_rules.enabled=1 AND excluded.enabled=1 THEN workflow_rules.enabled_at ELSE excluded.enabled_at END,
      delay_minutes=excluded.delay_minutes, requires_attendance=excluded.requires_attendance,
      subject=excluded.subject, text=excluded.text, updated_at=excluded.updated_at, version=workflow_rules.version+1
    WHERE (workflow_rules.operator_id, workflow_rules.enabled, workflow_rules.delay_minutes,
      workflow_rules.requires_attendance, workflow_rules.subject, workflow_rules.text)
      IS NOT (excluded.operator_id, excluded.enabled, excluded.delay_minutes,
      excluded.requires_attendance, excluded.subject, excluded.text)
    RETURNING ${settingsColumns}`)
    .bind(createId(), Number(input.enabled), input.enabled ? timestamp : null, input.delayMinutes,
      Number(input.requiresAttendance), input.subject, input.text, timestamp, timestamp, operatorId, eventId)
    .first<SettingsRow>();
  return settingsView(row) ?? readFollowUp(db, eventId);
}
