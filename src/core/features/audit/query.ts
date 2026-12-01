import type { ActivityEntry } from "./activity";

type ErasureAuditEntry = Pick<ActivityEntry, "id" | "actorType" | "actorId" | "happenedAt"> & {
  action: "erased";
  subjectKind: "booking" | "availability_request";
};

const erasures = `SELECT id, actor_type, actor_id, happened_at, action, entity_kind AS subject_kind
  FROM anonymized_audit WHERE action = 'erased' AND entity_kind IN ('booking', 'availability_request')`;
const activity = `SELECT id, actor_type, actor_id, happened_at, action, subject_kind, subject_id FROM workspace_activity
  UNION ALL SELECT *, NULL FROM (${erasures})`;
const projection = `log.id, log.actor_type AS actorType, log.actor_id AS actorId, log.happened_at AS happenedAt,
  log.action, log.subject_kind AS subjectKind`;

class AuditQuery<T extends Pick<ActivityEntry, "id" | "happenedAt">> {
  constructor(private readonly db: D1Database, private readonly source: string, private readonly select: string, private readonly joins = "") {}

  async page(limit: number, offset: number) {
    const [count, rows] = await this.db.batch([
      this.db.prepare(`SELECT count(*) AS total FROM (${this.source})`),
      this.db.prepare(this.readSql("", "LIMIT ? OFFSET ?")).bind(limit, offset),
    ]);
    return { total: (count.results[0] as { total: number }).total, entries: rows.results as T[] };
  }

  /** Bounded keyset reads export all entries, including past the JSON page limit. */
  async *all(): AsyncGenerator<T> {
    let cursor: T | undefined;
    while (true) {
      const statement = this.db.prepare(this.readSql(cursor ? "WHERE (log.happened_at, log.id) < (?, ?)" : "", "LIMIT 500"));
      const rows = (await (cursor ? statement.bind(cursor.happenedAt, cursor.id) : statement).all<T>()).results;
      yield* rows;
      if (rows.length < 500) return;
      cursor = rows[rows.length - 1];
    }
  }

  private readSql(where: string, limit: string) {
    return `SELECT ${this.select} FROM (${this.source}) log ${this.joins} ${where}
      ORDER BY log.happened_at DESC, log.id DESC ${limit}`;
  }
}

// Keep the retained erasure projection anonymous. Other facts may show current
// actor labels. No invitee, workflow content or event detail is joined.
export function workspaceActivity(db: D1Database) {
  return new AuditQuery<ActivityEntry>(db, activity,
    `${projection}, log.subject_id AS subjectId, COALESCE(operator.display_name, credential.name) AS actorLabel`,
    `LEFT JOIN oa_operators operator ON log.action <> 'erased' AND log.actor_type = 'operator'
       AND operator.id = log.actor_id AND operator.status = 'active'
     LEFT JOIN api_credentials credential ON log.action <> 'erased' AND log.actor_type = 'api_credential' AND credential.id = log.actor_id`);
}

export function erasureAudit(db: D1Database) {
  return new AuditQuery<ErasureAuditEntry>(db, erasures, projection);
}
