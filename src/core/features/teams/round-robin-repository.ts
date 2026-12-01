import { createId, nowIso } from "../../shared/ids";
import { apiHosts } from "../api-credentials";

const resetAction = "round_robin_window_reset";
const resetsForPool = `FROM workspace_audit WHERE action = '${resetAction}' AND subject_id = ?1`;
const resetOrder = "ORDER BY created_at DESC, id DESC LIMIT 1";
const bookingProjection = `b.id, b.invitee_name AS inviteeName, b.event_title AS eventTitle,
  b.state, a.assigned_at AS assignedAt, o.start_at AS startAt, b.host_timezone AS timezone`;
const bookingJoin = `FROM round_robin_pool_hosts h JOIN round_robin_assignments a ON a.pool_host_id = h.id
  JOIN bookings b ON b.id = a.booking_id LEFT JOIN booking_occurrences o ON o.id = b.current_occurrence_id AND o.booking_id = b.id`;
const inWindow = "a.assigned_at >= ?2 AND a.assigned_at <= ?3 AND a.created_at <= ?3 AND (?4 IS NULL OR a.assigned_at > ?4)";

export class RoundRobinRepository {
  constructor(private readonly db: D1Database) {}

  async pools() {
    return (await this.db.prepare(`SELECT p.id, p.event_type_id AS eventTypeId, e.title
      FROM round_robin_pools p JOIN event_types e ON e.id = p.event_type_id ORDER BY e.title, p.id`)
      .all<{ id: string; eventTypeId: string; title: string }>()).results;
  }

  async options() {
    const [hosts, events, people] = await Promise.all([
      apiHosts(this.db),
      this.db.prepare("SELECT id, title FROM event_types ORDER BY title, id").all<{ id: string; title: string }>(),
      this.db.prepare("SELECT id, display_name AS name FROM oa_operators WHERE status = 'active' ORDER BY display_name, id")
        .all<{ id: string; name: string }>(),
    ]);
    const registered = new Set(hosts.map(host => host.operatorId));
    return {
      hosts: hosts.map(({ id, name }) => ({ id, name })),
      events: events.results,
      unregistered: people.results.filter(person => !registered.has(person.id)),
    };
  }

  async createPool(eventTypeId: string, hosts: Array<{ hostId: string; weight: number }>) {
    const id = createId(), now = nowIso();
    const members = hosts.map(host => ({ ...host, id: createId() }));
    const [pool] = await this.db.batch([
      this.db.prepare(`INSERT INTO round_robin_pools (id, event_type_id, created_at, updated_at)
        SELECT ?1, id, ?2, ?2 FROM event_types WHERE id = ?3 ON CONFLICT(event_type_id) DO NOTHING`)
        .bind(id, now, eventTypeId),
      this.db.prepare(`INSERT INTO round_robin_pool_hosts (id, pool_id, host_id, weight, created_at, updated_at)
        SELECT member.value ->> '$.id', p.id, member.value ->> '$.hostId', member.value ->> '$.weight', ?2, ?2
        FROM round_robin_pools p CROSS JOIN json_each(?3) member WHERE p.id = ?1`).bind(id, now, JSON.stringify(members)),
    ]);
    return pool.meta.changes ? { id, eventTypeId } : null;
  }

  /** An external scheduler can record the initial assignment once the corresponding Dial booking exists. */
  async recordAssignment(poolId: string, bookingId: string, hostId: string) {
    const now = nowIso();
    const [insert, existing] = await this.db.batch<{ poolId: string; hostId: string }>([
      this.db.prepare(`INSERT INTO round_robin_assignments (id, pool_host_id, booking_id, assigned_at, created_at, updated_at)
        SELECT ?1, h.id, b.id, b.created_at, ?2, ?2 FROM round_robin_pools p
        JOIN round_robin_pool_hosts h ON h.pool_id = p.id AND h.host_id = ?3
        JOIN bookings b ON b.event_type_id = p.event_type_id AND b.id = ?4
        WHERE p.id = ?5 ON CONFLICT(booking_id) DO NOTHING`).bind(createId(), now, hostId, bookingId, poolId),
      this.db.prepare(`SELECT h.host_id AS hostId, h.pool_id AS poolId FROM round_robin_assignments a
        JOIN round_robin_pool_hosts h ON h.id = a.pool_host_id WHERE a.booking_id = ?`).bind(bookingId),
    ]);
    const assignment = existing.results[0];
    if (!assignment) return "not_found";
    if (assignment.poolId !== poolId || assignment.hostId !== hostId) return "assignment_conflict";
    return insert.meta.changes ? "recorded" : "existing";
  }

  async resetAt(poolId: string, asOf: string) {
    return this.db.prepare(`SELECT id, created_at AS at FROM (SELECT id, created_at ${resetsForPool} AND created_at <= ?2 ${resetOrder})`)
      .bind(poolId, asOf).first<{ id: string; at: string }>();
  }

  async balances(poolId: string, range: AssignmentRange) {
    return (await this.db.prepare(`SELECT h.host_id AS hostId,
        COALESCE(p.name, o.display_name, 'Former host') AS name, h.weight, COUNT(a.id) AS assignedCount
      FROM round_robin_pool_hosts h LEFT JOIN host_profiles p ON p.id = h.host_id
      LEFT JOIN api_hosts api ON api.id = h.host_id
      LEFT JOIN oa_operators o ON o.id = api.operator_id AND o.status = 'active'
      LEFT JOIN round_robin_assignments a ON a.pool_host_id = h.id AND ${inWindow}
      WHERE h.pool_id = ?1 GROUP BY h.id ORDER BY name, h.host_id`)
      .bind(poolId, range.from, range.asOf, range.resetAt)
      .all<{ hostId: string; name: string; weight: number; assignedCount: number }>()).results;
  }

  async bookings(poolId: string, hostId: string, range: AssignmentRange, offset: number, limit: number) {
    return (await this.db.prepare(`SELECT ${bookingProjection} ${bookingJoin}
      WHERE h.pool_id = ?1 AND h.host_id = ?5 AND ${inWindow}
      ORDER BY a.assigned_at DESC, a.booking_id DESC LIMIT ?6 OFFSET ?7`)
      .bind(poolId, range.from, range.asOf, range.resetAt, hostId, limit, offset)
      .all<CountedBooking>()).results;
  }

  async booking(bookingId: string) {
    return this.db.prepare(`SELECT ${bookingProjection} ${bookingJoin} WHERE a.booking_id = ?`).bind(bookingId).first<CountedBooking>();
  }

  async reset(poolId: string, actorId: string, previousResetId: string | null) {
    const id = createId();
    const result = await this.db.prepare(`INSERT INTO workspace_audit (id, action, subject_id, actor_id, created_at, updated_at)
      SELECT ?2, '${resetAction}', p.id, ?3, clock.at, clock.at FROM round_robin_pools p
      CROSS JOIN (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AS at) clock
      WHERE p.id = ?1 AND (SELECT id ${resetsForPool} ${resetOrder}) IS ?4
      RETURNING id, created_at AS at`).bind(poolId, id, actorId, previousResetId).first<{ id: string; at: string }>();
    return result;
  }
}

export type AssignmentRange = { from: string; asOf: string; resetAt: string | null };

type CountedBooking = {
  id: string;
  inviteeName: string;
  eventTitle: string;
  state: "confirmed" | "rescheduled" | "cancelled";
  assignedAt: string;
  startAt: string | null;
  timezone: string;
};
