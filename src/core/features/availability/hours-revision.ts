/** A person's saved hours as somebody saw them: when they last changed, or null when there were none yet. */
export type HoursRevision = string | null;

/** A condition on availability_schedules: nobody has saved these hours since they were seen. Without a revision it always holds.
 * Hours made since then for somebody who had none, and never saved, are as good as none. */
export function unchangedSince(seen: HoursRevision | undefined) {
  if (seen === undefined) return { sql: "1", params: [] };
  return seen === null ? { sql: "updated_at=created_at", params: [] } : { sql: "updated_at=?", params: [seen] };
}
