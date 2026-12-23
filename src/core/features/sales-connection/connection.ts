import { createId, nowIso } from "../../shared/ids";
import { seal, unseal } from "../../platform/crypto/sealed";
import { bookingChanges } from "../bookings";
import { webhookEndpoint } from "../webhooks";

type Row = {
  generation: string; endpoint: string; secret: string; toldAfter: string; connectedAt: string; lastToldAt: string | null;
  problem: "unreachable" | "refused" | null; problemSince: string | null; refusedEvents: number;
};
type Change = Awaited<ReturnType<typeof bookingChanges>>["changes"][number];
const fields = `generation,endpoint,secret_ciphertext AS secret,told_after AS toldAfter,connected_at AS connectedAt,
  last_told_at AS lastToldAt,problem,problem_since AS problemSince,refused_events AS refusedEvents`;
// One minute's share. What is left goes in the next minute, so a long absence never crowds out Dial's own work.
const perRun = 25, runMs = 20_000, dayMs = 86_400_000;

export class SalesConnectionError extends Error {}

/** `https://sales.example/api/v1/signals/SOURCE#SECRET`, copied from the tool that keeps the deals. */
export function readConnection(value: string) {
  const [address, secret, extra] = value.trim().split("#");
  if (extra !== undefined || !secret || !/^[\x21-\x7e]{32,512}$/.test(secret) || !URL.canParse(address)) return null;
  const url = new URL(address);
  return url.protocol === "https:" && !url.username && !url.password && !url.search ? { endpoint: url.href.replace(/\/$/, ""), secret } : null;
}

async function signature(secret: string, value: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value))), byte => byte.toString(16).padStart(2, "0")).join("");
}

const types: Record<string, string> = {
  "booking.created.v1": "meeting.booked", "booking.rescheduled.v1": "meeting.rescheduled", "booking.canceled.v1": "meeting.cancelled",
  "booking.attendance.v1": "meeting.completed", "booking.no-show.v1": "meeting.no_show",
};

/** What the deal is told about one change to a booking: only what this change itself fixed. */
export function callEvent(change: Change, endAt: string | undefined, origin: string) {
  const { booking } = change, deal = booking.opportunityAssociation?.opportunityId;
  return {
    eventId: change.eventId, type: types[change.type], occurredAt: change.occurredAt, email: booking.invitee.email,
    ...(deal ? { record: { type: "opportunity", id: deal } } : {}),
    data: {
      name: booking.invitee.name,
      call: {
        id: booking.id, title: booking.eventTitle, ...(change.startAt ? { start: change.startAt } : {}), ...(endAt ? { end: endAt } : {}),
        ...(change.previousStartAt ? { previousStart: change.previousStartAt } : {}),
        ...(change.type === "booking.canceled.v1" && change.reason ? { reason: change.reason } : {}), url: `${origin}/app/bookings/${booking.id}`,
      },
    },
  };
}

/**
 * INTEG-004: Dial's side of one connection to the tool that keeps the deals. Dial stays the only place
 * a booking lives; the other tool hears of each change once, in order, however long it was away.
 */
export class SalesConnection {
  constructor(private readonly db: D1Database, private readonly sessionSecret: string, private readonly transport: typeof fetch, private readonly origin: string) {}

  private row() { return this.db.prepare(`SELECT ${fields} FROM sales_connections WHERE id='default'`).first<Row>(); }

  async status() {
    const row = await this.row();
    return row ? { connected: true as const, host: new URL(row.endpoint).host, connectedAt: row.connectedAt, lastToldAt: row.lastToldAt,
      problem: row.problem, problemSince: row.problemSince, refusedEvents: row.refusedEvents } : { connected: false as const };
  }

  /** One signed request. No answer is null, so nobody mistakes it for a refusal. */
  private async post(endpoint: string, secret: string, body: unknown) {
    try {
      const text = JSON.stringify(body), timestamp = String(Math.floor(Date.now() / 1000));
      const response = await this.transport(endpoint, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), body: text,
        headers: { "Content-Type": "application/json", "X-Orbit-Timestamp": timestamp, "X-Orbit-Signature": await signature(secret, `${timestamp}.${text}`) } });
      return { status: response.status, answer: await response.json().catch(() => null) as { connected?: unknown } | null };
    } catch { return null; }
  }

  /** Tries the pasted connection before keeping it. A new key for the same tool goes on where the old one stopped. */
  async connect(value: string, recent: boolean, now = new Date()) {
    const parsed = readConnection(value);
    if (!parsed) throw new SalesConnectionError("Paste the whole connection: it starts with https:// and has one # sign in it.");
    const endpoint = await webhookEndpoint(parsed.endpoint, this.transport).catch(() => null);
    const tried = endpoint ? await this.post(endpoint, parsed.secret, {}) : null;
    if (!tried || tried.status >= 500) throw new SalesConnectionError("That address did not answer. Check that the other tool is running, then connect again.");
    if (tried.status === 400) throw new SalesConnectionError("The other tool answered, but it is too old to take calls. Update it, then connect again.");
    if (tried.status !== 200 || tried.answer?.connected !== true) throw new SalesConnectionError("The other tool did not accept this connection. Copy a new one there and paste it here.");
    const before = await this.row(), same = before && new URL(before.endpoint).origin === new URL(parsed.endpoint).origin;
    await this.db.prepare(`INSERT INTO sales_connections(id,generation,endpoint,secret_ciphertext,told_after,connected_at) VALUES('default',?1,?2,?3,?4,?5)
      ON CONFLICT(id) DO UPDATE SET generation=?1,endpoint=?2,secret_ciphertext=?3,told_after=?4,connected_at=?5,problem=NULL,problem_since=NULL,refused_events=0,lease_until=NULL`)
      .bind(createId(), parsed.endpoint, await seal(parsed.secret, this.sessionSecret), same ? before.toldAfter : new Date(now.getTime() - (recent ? 30 * dayMs : 0)).toISOString(), now.toISOString()).run();
    return this.status();
  }

  /** Nothing more is told from here on. What the other tool already knows stays there. */
  async disconnect() { return (await this.db.prepare("DELETE FROM sales_connections WHERE id='default'").run()).meta.changes > 0; }

  private async problem(generation: string, status: number | undefined) {
    await this.db.prepare("UPDATE sales_connections SET problem_since=COALESCE(problem_since,?),problem=? WHERE id='default' AND generation=?")
      .bind(nowIso(), status === 401 || status === 403 ? "refused" : "unreachable", generation).run();
  }

  /** Every minute: each booking change after the saved position, oldest first. The first one that gets no answer stops the run and is tried again. */
  async run(now = new Date()) {
    const leased = await this.db.prepare("UPDATE sales_connections SET lease_until=? WHERE id='default' AND (lease_until IS NULL OR lease_until<=?)")
      .bind(new Date(now.getTime() + 2 * runMs).toISOString(), now.toISOString()).run();
    if (!leased.meta.changes) return;
    const row = (await this.row())!;
    try { await this.tell(row, now); }
    finally { await this.db.prepare("UPDATE sales_connections SET lease_until=NULL WHERE id='default' AND generation=?").bind(row.generation).run(); }
  }

  private async tell(row: Row, now: Date) {
    const { changes } = await bookingChanges(this.db, row.toldAfter, perRun, now.getTime());
    // While something is wrong, an empty check also finds out that it is mended.
    if (!changes.length && !row.problem) return;
    // A changed installation key makes the stored one unreadable: the owner has to connect again.
    const secret = await unseal(row.secret, this.sessionSecret).catch(() => null);
    if (secret === null) return this.problem(row.generation, 401);
    const endpoint = await webhookEndpoint(row.endpoint, this.transport).catch(() => null);
    if (!endpoint) return this.problem(row.generation, undefined);
    if (!changes.length) {
      const answer = await this.post(endpoint, secret, {});
      return answer?.status === 200 ? this.answered(row.generation) : this.problem(row.generation, answer?.status);
    }
    const ends = new Map((await this.db.prepare("SELECT booking_id AS id,start_at AS startAt,end_at AS endAt FROM booking_occurrences WHERE booking_id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(changes.map(change => change.booking.id))).all<{ id: string; startAt: string; endAt: string }>()).results.map(item => [`${item.id} ${item.startAt}`, item.endAt]));
    const started = Date.now();
    for (const change of changes) {
      // The other tool finds its person by address and refuses a call without one, so a client who has none is passed over.
      if (!change.booking.invitee.email) {
        if (!await this.passOver(row.generation, change.eventId)) return;
        continue;
      }
      const status = (await this.post(endpoint, secret, callEvent(change, ends.get(`${change.booking.id} ${change.startAt}`), this.origin)))?.status;
      // 409: this event is already there. 400 and 413: it will never be accepted, so it must not hold up the rest.
      const refused = status === 400 || status === 413;
      if (!refused && status !== 200 && status !== 201 && status !== 409) return this.problem(row.generation, status);
      if (!await this.answered(row.generation, change.eventId, refused) || Date.now() - started > runMs) return;
    }
  }

  private async passOver(generation: string, eventId: string) {
    return (await this.db.prepare("UPDATE sales_connections SET told_after=? WHERE id='default' AND generation=?").bind(eventId, generation).run()).meta.changes > 0;
  }

  private async answered(generation: string, told?: string, refused = false) {
    return (await this.db.prepare(`UPDATE sales_connections SET problem=NULL,problem_since=NULL,told_after=COALESCE(?1,told_after),
      last_told_at=CASE WHEN ?1 IS NULL THEN last_told_at ELSE ?2 END,refused_events=refused_events+?3 WHERE id='default' AND generation=?4`)
      .bind(told ?? null, nowIso(), refused ? 1 : 0, generation).run()).meta.changes > 0;
  }
}
