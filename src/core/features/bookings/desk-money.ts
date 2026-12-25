import type { DeskMethod, DeskMoney } from "../../shared/desk-money";
import { createId } from "../../shared/ids";
import { isPerson, peopleSql, personOfBooking, type PersonRef } from "../../shared/people-sql";
import { nativeHostBooking } from "./delegation";

const columns = `m.id, m.amount_cents AS amountCents, m.currency, m.paid_on AS paidOn, m.method, m.operator_id AS operatorId,
  m.recorded_by AS recordedBy, m.recorded_at AS recordedAt, m.taken_back_at AS takenBackAt, m.taken_back_by AS takenBackBy`;
type Entry = Pick<DeskMoney, "amountCents" | "currency" | "paidOn" | "method" | "operatorId" | "recordedBy">;

export async function deskMoneyOf(db: D1Database, bookingIdsJson: string) {
  return (await db.prepare(`SELECT m.booking_id AS bookingId, ${columns} FROM booking_desk_money m
    WHERE m.booking_id IN (SELECT value FROM json_each(?)) ORDER BY m.recorded_at, m.id`).bind(bookingIdsJson).all<DeskMoney & { bookingId: string }>()).results;
}

/** Null when the same payment already stands on this visit and `another` does not say that this is a further one. */
export async function recordDeskMoney(db: D1Database, bookingId: string, entry: Entry, another: boolean, now: string) {
  const id = createId();
  const { meta } = await db.prepare(`INSERT INTO booking_desk_money (id, booking_id, amount_cents, currency, paid_on, method, operator_id, recorded_by, recorded_at)
    SELECT ?1, b.id, ?3, ?4, ?5, ?6, ?7, ?8, ?9 FROM bookings b WHERE b.id=?2 AND ${nativeHostBooking}
      AND (?10=1 OR NOT EXISTS (SELECT 1 FROM booking_desk_money m WHERE m.booking_id=b.id AND m.amount_cents=?3 AND m.currency=?4
        AND m.paid_on=?5 AND m.method=?6 AND m.taken_back_at IS NULL))`)
    .bind(id, bookingId, entry.amountCents, entry.currency, entry.paidOn, entry.method, entry.operatorId, entry.recordedBy, now, another ? 1 : 0).run();
  return meta.changes > 0 ? id : null;
}

export async function deskMoneyEntry(db: D1Database, id: string) {
  return db.prepare(`SELECT m.booking_id AS bookingId, ${columns} FROM booking_desk_money m JOIN bookings b ON b.id=m.booking_id
    WHERE m.id=? AND ${nativeHostBooking}`).bind(id).first<DeskMoney & { bookingId: string }>();
}

/** The first time stands: taking back what is already taken back changes nothing. */
export async function takeBackDeskMoney(db: D1Database, id: string, by: string, now: string) {
  await db.prepare("UPDATE booking_desk_money SET taken_back_at=?, taken_back_by=? WHERE id=? AND taken_back_at IS NULL").bind(now, by, id).run();
}

/** By the day the money was paid, whenever the visit is. Totals cover every page and leave out what was taken back. */
export async function deskMoneyBetween(db: D1Database, from: string, through: string, limit: number, offset: number) {
  const where = `FROM booking_desk_money m JOIN bookings b ON b.id=m.booking_id JOIN booking_occurrences o ON o.id=b.current_occurrence_id
    WHERE m.paid_on BETWEEN ? AND ? AND ${nativeHostBooking}`;
  const [entries, count, totals] = await db.batch([
    db.prepare(`SELECT m.booking_id AS bookingId, b.event_title AS visit, b.invitee_name AS client, o.start_at AS startAt, b.state,
        (SELECT json_object('id', p.id, 'handle', p.handle, 'name', p.name) FROM ${peopleSql} p WHERE ${isPerson(personOfBooking("b.id"))}) AS person, ${columns} ${where}
      ORDER BY m.paid_on, m.recorded_at, m.id LIMIT ? OFFSET ?`).bind(from, through, limit, offset),
    db.prepare(`SELECT count(*) AS n ${where}`).bind(from, through),
    db.prepare(`SELECT m.currency, m.method, count(*) AS payments, sum(m.amount_cents) AS amountCents ${where} AND m.taken_back_at IS NULL
      GROUP BY m.currency, m.method ORDER BY m.currency, m.method`).bind(from, through),
  ]);
  const found = entries.results as (DeskMoney & { bookingId: string; visit: string; client: string; startAt: string; state: string; person: string | null })[];
  return { entries: found.map(({ person, ...entry }) => ({ ...entry, ...(person ? { person: JSON.parse(person) as PersonRef } : {}) })),
    totalCount: (count.results[0] as { n: number }).n,
    totals: totals.results as { currency: string; method: DeskMethod; payments: number; amountCents: number }[] };
}
