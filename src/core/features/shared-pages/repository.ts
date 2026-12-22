import { createId, nowIso } from "../../shared/ids";
import { personOfBooking, personOfEvent } from "../../shared/people-sql";

/** One address over several people's events (TEAM-003). It is a team with a page address. */
export type SharedPageInput = { handle: string; slug: string; name: string; title: string; description: string; eventTypeIds: string[] };
export type SharedPageRecord = SharedPageInput & { id: string; createdAt: string; updatedAt: string };

const pages = `SELECT t.id,t.handle,t.slug,t.name,t.page_title AS title,t.page_description AS description,t.created_at AS createdAt,t.updated_at AS updatedAt,
  (SELECT json_group_array(event_type_id) FROM (SELECT event_type_id FROM team_event_types WHERE team_id=t.id ORDER BY event_type_id)) AS eventTypeIds
  FROM teams t WHERE t.handle IS NOT NULL`;
const record = (row: Omit<SharedPageRecord, "eventTypeIds"> & { eventTypeIds: string }): SharedPageRecord => ({ ...row, eventTypeIds: JSON.parse(row.eventTypeIds) });
type Row = Parameters<typeof record>[0];

export class SharedPagesRepository {
  constructor(private readonly db: D1Database) {}

  async list() { return (await this.db.prepare(`${pages} ORDER BY t.created_at,t.id`).all<Row>()).results.map(record); }
  async get(id: string) { const row = await this.db.prepare(`${pages} AND t.id=?`).bind(id).first<Row>(); return row ? record(row) : undefined; }
  async find(handle: string, slug: string) { const row = await this.db.prepare(`${pages} AND t.handle=? AND t.slug=?`).bind(handle, slug).first<Row>(); return row ? record(row) : undefined; }

  /** The oldest page of a handle, for someone who comes with the handle alone. */
  async slugOf(handle: string) { return await this.db.prepare("SELECT slug FROM teams WHERE handle=? ORDER BY created_at,id LIMIT 1").bind(handle).first<string>("slug"); }

  async save(input: SharedPageInput, id = createId()) {
    const now = nowIso();
    await this.db.batch([
      this.db.prepare(`INSERT INTO teams (id,name,host_id,handle,slug,page_title,page_description,created_at,updated_at) SELECT ?,?,id,?,?,?,?,?,? FROM host_profiles WHERE singleton_key='default'
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,handle=excluded.handle,slug=excluded.slug,page_title=excluded.page_title,page_description=excluded.page_description,updated_at=excluded.updated_at`)
        .bind(id, input.name, input.handle, input.slug, input.title, input.description, now, now),
      this.db.prepare("DELETE FROM team_event_types WHERE team_id=?").bind(id),
      ...input.eventTypeIds.map(event => this.db.prepare("INSERT INTO team_event_types (team_id,event_type_id,created_at,updated_at) VALUES (?,?,?,?)").bind(id, event, now, now)),
    ]);
    return (await this.get(id))!;
  }

  /** Close the address. The team itself stays: a webhook or a form may still name it. */
  async close(id: string) {
    await this.db.prepare("UPDATE teams SET handle=NULL,slug=NULL,updated_at=? WHERE id=?").bind(nowIso(), id).run();
  }

  /** Every booking still ahead of the person each event belongs to, whichever page it came through. */
  async bookingsAhead(eventTypeIds: string[]) {
    const { results } = await this.db.prepare(`SELECT e.value AS id,(SELECT count(*) FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id
        WHERE b.state IN ('confirmed','rescheduled') AND o.start_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND ${personOfBooking("b.id")} IS ${personOfEvent("e.value")}) AS ahead
      FROM json_each(?) e`).bind(JSON.stringify(eventTypeIds)).all<{ id: string; ahead: number }>();
    return new Map(results.map(row => [row.id, row.ahead]));
  }
}
