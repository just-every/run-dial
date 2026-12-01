type TeamEvent = { slug: string; title: string; description: string; durationMinutes: number };
type PublicTeamRow = { name: string; hostHandle: string } & (TeamEvent | { slug: null });

export type PublicTeamPage = {
  team: { handle: string; name: string };
  hostHandle: string;
  eventTypes: TeamEvent[];
};

export class TeamPagesRepository {
  constructor(private readonly db: D1Database) {}

  async exists(handle: string) {
    return Boolean(await this.db.prepare(`SELECT 1 FROM teams t JOIN host_profiles p ON p.id = t.host_id
      WHERE t.handle = ? AND p.singleton_key = 'default'`).bind(handle).first());
  }

  async read(handle: string): Promise<PublicTeamPage | undefined> {
    const { results } = await this.db.prepare(`SELECT t.name, p.handle AS hostHandle,
        e.slug, e.title, e.description, e.duration_minutes AS durationMinutes
      FROM teams t
      JOIN host_profiles p ON p.id = t.host_id
      LEFT JOIN team_event_types m ON m.team_id = t.id
      LEFT JOIN event_types e ON e.id = m.event_type_id AND e.status = 'published' AND e.listed = 1
      WHERE t.handle = ? AND p.singleton_key = 'default'
      ORDER BY e.created_at, e.id`).bind(handle).all<PublicTeamRow>();
    const first = results[0];
    if (!first) return undefined;
    return {
      team: { name: first.name, handle },
      hostHandle: first.hostHandle,
      eventTypes: results.flatMap(row => row.slug === null ? [] : [{
        slug: row.slug, title: row.title, description: row.description, durationMinutes: row.durationMinutes,
      }]),
    };
  }
}
