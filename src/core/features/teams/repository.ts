import { createId, nowIso } from "../../shared/ids";

type TeamInput = { name: string; handle: string | null; eventTypeIds: string[] };
type TeamRow = Omit<TeamInput, "eventTypeIds"> & { id: string; hostId: string; createdAt: string; updatedAt: string };

export class TeamsRepository {
  constructor(private readonly db: D1Database) {}

  async list(hostId: string) {
    const [teams, assignments] = await this.db.batch([
      this.db.prepare("SELECT id, name, handle, host_id AS hostId, created_at AS createdAt, updated_at AS updatedAt FROM teams WHERE host_id = ? ORDER BY created_at, id").bind(hostId),
      this.db.prepare(`SELECT m.team_id AS teamId, m.event_type_id AS eventTypeId
        FROM team_event_types m JOIN teams t ON t.id = m.team_id WHERE t.host_id = ? ORDER BY m.event_type_id`).bind(hostId),
    ]);
    const eventsByTeam = new Map<string, string[]>();
    for (const { teamId, eventTypeId } of assignments.results as { teamId: string; eventTypeId: string }[]) {
      const events = eventsByTeam.get(teamId) ?? [];
      events.push(eventTypeId);
      eventsByTeam.set(teamId, events);
    }
    return (teams.results as TeamRow[]).map(team => ({ ...team, eventTypeIds: eventsByTeam.get(team.id) ?? [] }));
  }

  async missingEvent(eventTypeIds: string[]) {
    if (!eventTypeIds.length) return undefined;
    const { results } = await this.db.prepare("SELECT id FROM event_types WHERE id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(eventTypeIds)).all<{ id: string }>();
    const found = new Set(results.map(event => event.id));
    return eventTypeIds.find(id => !found.has(id));
  }

  async create(input: TeamInput, hostId: string) {
    const id = createId(), now = nowIso(), eventTypeIds = [...new Set(input.eventTypeIds)];
    await this.db.batch([
      this.db.prepare("INSERT INTO teams (id, name, handle, host_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, input.name, input.handle, hostId, now, now),
      ...eventTypeIds.map(eventId => this.assignment(id, eventId, now)),
    ]);
    return { ...input, eventTypeIds, id, hostId, createdAt: now, updatedAt: now };
  }

  async update(id: string, input: TeamInput, hostId: string) {
    const now = nowIso();
    const [result] = await this.db.batch<TeamRow>([
      this.db.prepare(`UPDATE teams SET name = ?, handle = ?, updated_at = ? WHERE id = ? AND host_id = ?
        RETURNING id, name, handle, host_id AS hostId, created_at AS createdAt, updated_at AS updatedAt`)
        .bind(input.name, input.handle, now, id, hostId),
      this.db.prepare(`DELETE FROM team_event_types WHERE team_id = ? AND event_type_id NOT IN (SELECT value FROM json_each(?))
        AND EXISTS (SELECT 1 FROM teams WHERE id = ? AND host_id = ?)`)
        .bind(id, JSON.stringify(input.eventTypeIds), id, hostId),
      ...input.eventTypeIds.map(eventId => this.db.prepare(`INSERT INTO team_event_types (team_id, event_type_id, created_at, updated_at)
        SELECT id, ?, ?, ? FROM teams WHERE id = ? AND host_id = ?
        ON CONFLICT (team_id, event_type_id) DO NOTHING`).bind(eventId, now, now, id, hostId)),
    ]);
    const team = result.results[0];
    return team && { ...team, eventTypeIds: input.eventTypeIds };
  }

  private assignment(id: string, eventId: string, now: string) {
    return this.db.prepare("INSERT INTO team_event_types (team_id, event_type_id, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .bind(id, eventId, now, now);
  }
}
