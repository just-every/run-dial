import { createId, nowIso } from "../../shared/ids";
import { nextEventTimestampSql } from "../../shared/event-revision";
import { peopleSql, personOfBooking } from "../../shared/people-sql";
import { phoneReading } from "../../shared/phone";
import { without } from "../../shared/without";
import type { ProfileInput, ProfileRecord } from "./repository";

export type Person = { id: string; handle: string; name: string; timezone: string; first: boolean; removedAt: string | null };
type Row = Omit<ProfileRecord, "focusAreas" | "socialProof" | "phoneNumbers"> & { focusAreas: string; socialProof: string; removedAt: string | null };
// The country belongs to the business, so everyone here reads local phone numbers by the one the first profile states.
const columns = "id,handle,name,title,biography,timezone,(SELECT country FROM host_profiles WHERE singleton_key='default') AS country,focus_areas_json AS focusAreas,social_proof_json AS socialProof,removed_at AS removedAt,created_at AS createdAt,updated_at AS updatedAt";
const record = (row: Row): ProfileRecord =>
  ({ ...without(row, "removedAt"), phoneNumbers: phoneReading(row), focusAreas: JSON.parse(row.focusAreas), socialProof: JSON.parse(row.socialProof) });

const ahead = "b.state IN ('confirmed','rescheduled') AND o.is_current=1 AND o.end_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')";
/** Anything that still holds this person to a time: a booking ahead, a request the host has not answered, or a payer mid-checkout. */
const obligations = (person: string) => `
  SELECT b.id,b.event_title AS eventTitle,o.start_at AS startAt,b.state FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id
    WHERE ${ahead} AND ${personOfBooking("b.id")}=${person}
  UNION ALL SELECT r.booking_id,r.event_title,r.start_at,'pending_approval' FROM booking_approval_requests r JOIN api_event_hosts e ON e.event_type_id=r.event_type_id
    WHERE r.state='pending' AND r.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND e.host_id=${person}
  UNION ALL SELECT h.id,'',h.start_at,'payment_pending' FROM payment_holds h JOIN api_event_hosts e ON e.event_type_id=h.event_type_id
    WHERE h.state IN ('held','processing') AND e.host_id=${person}`;
export type Obligation = { id: string; eventTitle: string; startAt: string; state: string };

/** Everyone after the first person (TEAM-001). The first person is the host profile and cannot be removed. */
export class PeopleRepository {
  constructor(private readonly db: D1Database) {}

  async list(): Promise<Person[]> {
    const { results } = await this.db.prepare(`SELECT id,handle,name,timezone,is_first AS first,removed_at AS removedAt FROM ${peopleSql} ORDER BY is_first DESC,created_at,id`)
      .all<Omit<Person, "first"> & { first: number }>();
    return results.map(row => ({ ...row, first: row.first === 1 }));
  }

  async get(id: string) {
    const row = await this.db.prepare(`SELECT ${columns} FROM api_hosts WHERE id=? AND handle IS NOT NULL`).bind(id).first<Row>();
    return row ? record(row) : undefined;
  }

  /** Their public page, or with a slug that one event's page: nobody's page shows another person's event. */
  async byHandle(handle: string, slug?: string) {
    const row = await this.db.prepare(`SELECT ${columns} FROM api_hosts p WHERE p.handle=? AND p.removed_at IS NULL
      AND (? IS NULL OR EXISTS (SELECT 1 FROM api_event_hosts x JOIN event_types e ON e.id=x.event_type_id WHERE x.host_id=p.id AND e.slug=?))`)
      .bind(handle, slug ?? null, slug ?? null).first<Row>();
    return row ? record(row) : undefined;
  }

  /** Add a person, or bring back the one who had this address with everything still theirs. */
  async add(input: ProfileInput) {
    const now = nowIso();
    const row = await this.db.prepare(`INSERT INTO api_hosts (id,handle,name,title,biography,timezone,focus_areas_json,social_proof_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(handle) WHERE handle IS NOT NULL DO UPDATE SET name=excluded.name,title=excluded.title,biography=excluded.biography,timezone=excluded.timezone,
        focus_areas_json=excluded.focus_areas_json,social_proof_json=excluded.social_proof_json,removed_at=NULL,updated_at=excluded.updated_at
      WHERE api_hosts.removed_at IS NOT NULL RETURNING id`)
      .bind(createId(), input.handle, ...content(input), now, now).first<{ id: string }>();
    return row ? this.get(row.id) : undefined;
  }

  async save(id: string, input: ProfileInput) {
    await this.db.prepare("UPDATE api_hosts SET handle=?,name=?,title=?,biography=?,timezone=?,focus_areas_json=?,social_proof_json=?,updated_at=? WHERE id=? AND handle IS NOT NULL AND removed_at IS NULL")
      .bind(input.handle, ...content(input), nowIso(), id).run();
    return this.get(id);
  }

  async obligations(id: string) {
    return (await this.db.prepare(`${obligations("?1")} ORDER BY startAt LIMIT 100`).bind(id).all<Obligation>()).results;
  }

  /** The check and the removal are one statement, so a booking that lands first keeps the person. */
  async remove(id: string) {
    const now = nowIso(), gone = "EXISTS (SELECT 1 FROM api_hosts WHERE id=? AND removed_at=?)";
    const [removed] = await this.db.batch([
      this.db.prepare(`UPDATE api_hosts SET removed_at=COALESCE(removed_at,?2),updated_at=iif(removed_at IS NULL,?2,updated_at)
        WHERE id=?1 AND handle IS NOT NULL AND (removed_at IS NOT NULL OR NOT EXISTS (${obligations("?1")})) RETURNING id`).bind(id, now),
      this.db.prepare(`UPDATE event_types SET status='disabled',updated_at=${nextEventTimestampSql} WHERE status='published' AND id IN (SELECT event_type_id FROM api_event_hosts WHERE host_id=?) AND ${gone}`).bind(now, id, id, now),
      this.db.prepare(`UPDATE booking_links SET revoked_at=?,updated_at=? WHERE revoked_at IS NULL AND consumed_at IS NULL AND event_type_id IN (SELECT event_type_id FROM api_event_hosts WHERE host_id=?) AND ${gone}`).bind(now, now, id, id, now),
    ]);
    return removed.results.length === 1;
  }
}

function content(input: ProfileInput) {
  return [input.name, input.title, input.biography, input.timezone, JSON.stringify(input.focusAreas), JSON.stringify(input.socialProof)];
}
