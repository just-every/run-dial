import { encodeTime } from "ulid";
import type { OutsideEvent } from "../../../agent-door/outside";
import { creditSales } from "../payments";
import { nativeHostBooking } from "./delegation";

type Row = { id: string; action: string; at: string; bookingId: string; known: number };

const outsider = (email: string) => `NOT EXISTS (SELECT 1 FROM oa_operators WHERE email=${email})
  AND NOT EXISTS (SELECT 1 FROM person_erasure_locks WHERE email=${email})`;

/**
 * What invitees did on their own since a time. Dial confirms, mails and reminds by itself, so a booking waits for the
 * company only when the person has never booked before, or when it needs a yes. Each query starts at an index, so a quiet
 * look reads next to nothing.
 */
export async function outsideEvents(db: D1Database, { since, limit }: { since: string; limit: number }): Promise<OutsideEvent[]> {
  const [history, approvals, requests, sales] = await db.batch([
    // A history ID carries its time. A booking a person here approved is no news to them.
    db.prepare(`SELECT h.id, h.action, h.created_at AS at, b.id AS bookingId,
        EXISTS (SELECT 1 FROM bookings e WHERE lower(trim(e.invitee_email))=lower(trim(b.invitee_email)) AND e.created_at<b.created_at) AS known
      FROM booking_history h JOIN bookings b ON b.id=h.booking_id
      WHERE h.id>=? AND h.actor_type='invitee' AND h.action IN ('created','rescheduled','cancelled')
        AND (h.action='cancelled' OR b.state<>'cancelled') AND ${nativeHostBooking} AND ${outsider("b.invitee_email_folded")}
        AND NOT (h.action='created' AND EXISTS (SELECT 1 FROM booking_approval_requests a WHERE a.booking_id=b.id))
      ORDER BY h.id LIMIT ?`).bind(encodeTime(Date.parse(since), 10), limit),
    db.prepare(`SELECT id, created_at AS at FROM booking_approval_requests
      WHERE state='pending' AND expires_at>? AND created_at>=? AND ${outsider("lower(trim(invitee_email))")}
      ORDER BY created_at LIMIT ?`).bind(new Date().toISOString(), since, limit),
    db.prepare(`SELECT id, submitted_at AS at FROM availability_requests
      WHERE state='submitted' AND submitted_at>=? AND ${outsider("lower(trim(invitee_email))")}
      ORDER BY submitted_at LIMIT ?`).bind(since, limit),
    // Nothing else tells the company that a package or gift certificate was sold.
    db.prepare(`SELECT s.id, s.paidAt AS at,
        EXISTS (SELECT 1 FROM bookings e WHERE lower(trim(e.invitee_email))=s.email AND e.created_at<s.paidAt) AS known
      FROM (${creditSales} AND e.state<>'erased') s
      WHERE s.paidAt>=? AND ${outsider("s.email")}
      ORDER BY s.paidAt LIMIT ?`).bind(since, limit),
  ]);
  return [
    ...(history.results as Row[]).map(row => ({ id: row.id, kind: row.action === "created" ? "booked" : "changed", at: row.at,
      waits: row.action === "created" && !row.known, open: { tool: "dial.bookings.read", args: { id: row.bookingId } } })),
    ...(approvals.results as Row[]).map(row => ({ id: row.id, kind: "booked", at: row.at, waits: true, open: { tool: "dial.bookings.approvals_list", args: {} } })),
    ...(requests.results as Row[]).map(row => ({ id: row.id, kind: "wrote", at: row.at, waits: true, open: { tool: "dial.requests.read", args: { id: row.id } } })),
    ...(sales.results as Row[]).map(row => ({ id: row.id, kind: "paid", at: row.at, waits: !row.known, open: { tool: "dial.entitlements.list", args: {} } })),
  ].sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0).slice(0, limit);
}
