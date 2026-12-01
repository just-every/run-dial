const skipReasons = new Set([
  "booking_cancelled", "superseded_occurrence", "reschedule_requested", "reminder_offset_elapsed",
  "workflow_reminder_disabled", "workflow_authority_revoked", "restored_historical_command",
]);

export function isCustomReminderSkip(reason: string | null) {
  return reason !== null && skipReasons.has(reason);
}

export const customReminderSkipSql = `d.kind = 'reminder'
  AND (CASE WHEN json_valid(d.payload_json) THEN json_type(d.payload_json, '$.customReminder') END) IS 'object'
  AND COALESCE(d.last_error_code IN (${[...skipReasons].map(reason => `'${reason}'`).join(", ")}), 0)`;
