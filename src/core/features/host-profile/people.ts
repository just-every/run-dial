import { createId, nowIso } from "../../shared/ids";
import { nextEventTimestampSql } from "../../shared/event-revision";
import { isPerson, peopleSql, personOfBooking, personOfEvent, transferredEvent } from "../../shared/people-sql";
import { phoneReading } from "../../shared/phone";
import { without } from "../../shared/without";
import type { ProfileInput, ProfileRecord } from "./repository";

export type Person = { id: string; handle: string; name: string; timezone: string; first: boolean; removedAt: string | null; noticeEmail: string | null };
/** Someone a client can book now, by a page of their own. */
export type OpenPerson = { handle: string; name: string; title: string };
/** `hosts`: this address belongs to an operator, who already gets the hosts' mail about every booking. */
export type Mailbox = { id: string; name: string; email: string | null; hosts: boolean };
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
    const { results } = await this.db.prepare(`SELECT id,handle,name,timezone,is_first AS first,removed_at AS removedAt,(SELECT notice_email FROM api_hosts a WHERE a.id=p.id) AS noticeEmail FROM ${peopleSql} p ORDER BY is_first DESC,created_at,id`)
      .all<Omit<Person, "first"> & { first: number }>();
    return results.map(row => ({ ...row, first: row.first === 1 }));
  }

  /** Who a visitor can book: only someone whose page is up and lists an event that takes direct bookings.
   * A closed page names nobody in a Dial that has only ever had one person; `alone` names that person too. */
  async open({ alone = false } = {}): Promise<OpenPerson[]> {
    const { results } = await this.db.prepare(`SELECT p.handle,p.name,COALESCE((SELECT title FROM api_hosts a WHERE a.id=p.id),(SELECT title FROM host_profiles h WHERE h.id=p.id)) AS title
      FROM ${peopleSql} p WHERE p.removed_at IS NULL ${alone ? "" : "AND EXISTS (SELECT 1 FROM api_hosts WHERE handle IS NOT NULL)"}
        AND EXISTS (SELECT 1 FROM event_types e WHERE e.status='published' AND e.listed=1 AND e.request_only=0 AND NOT ${transferredEvent("e.id")} AND ${isPerson(personOfEvent("e.id"))})
      ORDER BY p.is_first DESC,p.created_at,p.id LIMIT 50`).all<OpenPerson>();
    return results;
  }

  /** The name on a page that is closed because its person left. Any other closed page stays unexplained. */
  async left(handle: string) {
    return this.db.prepare("SELECT name FROM api_hosts WHERE handle=? AND removed_at IS NOT NULL").bind(handle).first<string>("name");
  }

  /** Where an added person hears about their own bookings. The first person hears as this Dial's operator. */
  async mailbox(id: string) {
    const row = await this.db.prepare(`SELECT p.id,p.name,p.notice_email AS email,EXISTS (SELECT 1 FROM operators o JOIN oa_operators a ON a.id=o.id
      WHERE o.removed_at IS NULL AND a.status='active' AND a.role='owner' AND o.normalized_email=lower(trim(p.notice_email))) AS hosts FROM api_hosts p WHERE p.id=? AND p.handle IS NOT NULL`)
      .bind(id).first<Omit<Mailbox, "hosts"> & { hosts: number }>();
    return row ? { ...row, hosts: row.hosts === 1 } : undefined;
  }

  /** Mail already waiting for them follows them to a new address, unless an operator has it and hears anyway.
   * Without an address it is refused when it is due. */
  async setNoticeEmail(id: string, email: string | null) {
    const now = nowIso();
    await this.db.batch([
      this.db.prepare("UPDATE api_hosts SET notice_email=? WHERE id=? AND handle IS NOT NULL").bind(email, id),
      ...(email ? [this.db.prepare("UPDATE delivery_outbox SET payload_json=json_set(payload_json,'$.to',?),updated_at=? WHERE state='pending' AND json_extract(payload_json,'$.wireMail') IS NULL AND json_extract(payload_json,'$.personAccess.id')=? AND NOT EXISTS (SELECT 1 FROM operators WHERE removed_at IS NULL AND normalized_email=lower(?))").bind(email, now, id, email)] : []),
    ]);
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

  /** Add a person, or bring back the one who had this address with everything still theirs except where they were
   * mailed: the handle may now be somebody else's. */
  async add(input: ProfileInput) {
    const now = nowIso();
    const row = await this.db.prepare(`INSERT INTO api_hosts (id,handle,name,title,biography,timezone,focus_areas_json,social_proof_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(handle) WHERE handle IS NOT NULL DO UPDATE SET name=excluded.name,title=excluded.title,biography=excluded.biography,timezone=excluded.timezone,
        focus_areas_json=excluded.focus_areas_json,social_proof_json=excluded.social_proof_json,notice_email=NULL,removed_at=NULL,updated_at=excluded.updated_at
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
