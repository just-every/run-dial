import { hashToken } from "../../platform/auth/tokens";
import { STOPS_AT_ONCE, stopAddress, type RelayStops, type Stop } from "./company-stops";

const relayWords = "The company’s mail relay";
/** An address no other tool could read is still one person's here. */
const spelled = (address: string) => stopAddress(address) ?? address.trim().toLowerCase();
/** What remains of an erased person's address. */
const oneWay = (address: string, secret: string) => hashToken(`letter-stop:${address}`, secret);

/** `sure` is false when nobody could say when the person said it. Such a stop never undoes a yes. */
type Heard = Stop & { told?: boolean; sure?: boolean };

/**
 * PUBLIC-006: who said "do not write to me", here or to another tool of the company. It holds back letters and nothing
 * else. An exact blocked address is a stop too, and keeps its own stricter meaning.
 */
export class LetterStops {
  constructor(private readonly db: D1Database, private readonly secret: string, private readonly relay?: RelayStops) {}

  /** Adds stops, never lifts one. The latest day somebody said it stands, with its words, so that it outlasts a yes given
   * to another tool in between. It takes a new place in the list, and the relay is told again. An older one changes nothing. */
  async record(stops: readonly Heard[]) {
    if (!stops.length) return { taken: 0, already: 0, newer_yes: [] };
    const now = new Date().toISOString();
    const given = JSON.stringify(await Promise.all(stops.map(async stop => ({ email: stop.email, mark: await oneWay(stop.email, this.secret), at: stop.at,
      said_to: stop.said_to, told: stop.told ? now : null, over: stop.sure === false ? "" : stop.at }))));
    const rows = "SELECT key AS row, value ->> 'email' AS email, value ->> 'mark' AS mark, value ->> 'at' AS at, value ->> 'said_to' AS said_to, value ->> 'told' AS told, value ->> 'over' AS over FROM json_each(?)";
    const [added, known] = await this.db.batch<{ email: string; yes_at: string | null }>([
      this.db.prepare(`INSERT OR REPLACE INTO letter_stops(address, erased, stopped_at, said_to, told_at)
        SELECT COALESCE(e.address, g.email), e.address IS NOT NULL, g.at, CASE WHEN e.address IS NULL THEN g.said_to ELSE '' END, g.told
        FROM (${rows}) g LEFT JOIN letter_stops e ON e.address = g.mark
        WHERE NOT EXISTS (SELECT 1 FROM letter_stops s WHERE s.address IN (g.email, g.mark) AND (s.lifted_at IS NULL AND s.stopped_at >= g.over OR s.lifted_at > g.over))
        ORDER BY g.row RETURNING address`).bind(given),
      this.db.prepare(`SELECT g.email, s.address, s.lifted_at AS yes_at FROM (${rows}) g JOIN letter_stops s ON s.address IN (g.email, g.mark) ORDER BY g.row`).bind(given),
    ]);
    const newer_yes = known.results.flatMap(({ email, yes_at }) => yes_at ? [{ email, yes_at }] : []);
    const taken = added.results.length;
    return { taken, already: known.results.length - taken - newer_yes.length, newer_yes };
  }

  /** Every exact blocked address is a stop that Dial heard itself, also one from before Dial kept this list. */
  private async gather() {
    const rules = (await this.db.prepare(`SELECT value AS email, created_at AS at FROM blocked_address_rules r WHERE kind = 'email'
      AND NOT EXISTS (SELECT 1 FROM letter_stops s WHERE s.address = r.value AND (s.lifted_at IS NULL AND s.stopped_at >= r.created_at OR s.lifted_at > r.created_at))
      ORDER BY created_at, id`).all<{ email: string; at: string }>()).results;
    for (let from = 0; from < rules.length; from += STOPS_AT_ONCE)
      await this.record(rules.slice(from, from + STOPS_AT_ONCE).map(({ email, at }) => ({ email: spelled(email), at, said_to: "Dial, under Blocked addresses" })));
  }

  async take(stops: readonly Stop[]) {
    await this.gather();
    return this.record(stops);
  }

  /** In the order recorded here. `given` are the addresses that the asker has just named and need not hear again. */
  async read(since = "", given: readonly string[] = []) {
    await this.gather();
    const last = await this.db.prepare("SELECT COALESCE(MAX(position), 0) AS position FROM letter_stops").first<number>("position") ?? 0;
    const asked = Number(/^dial:(\d{1,15})$/.exec(since)?.[1] ?? 0);
    // A mark this list never gave, as after an older backup came back, starts again. A stop twice does no harm.
    const from = asked > last ? 0 : asked;
    const found = (await this.db.prepare(`SELECT position, address AS email, stopped_at AS at, said_to FROM letter_stops
      WHERE position > ? AND position <= ? AND lifted_at IS NULL AND erased = 0 AND address NOT IN (SELECT value FROM json_each(?))
      ORDER BY position LIMIT ?`).bind(from, last, JSON.stringify(given), STOPS_AT_ONCE + 1).all<Stop & { position: number }>()).results;
    const more = found.length > STOPS_AT_ONCE, page = found.slice(0, STOPS_AT_ONCE), until = more ? page.at(-1)!.position : last;
    const address_unknown = await this.db.prepare("SELECT COUNT(*) AS n FROM letter_stops WHERE position > ? AND position <= ? AND lifted_at IS NULL AND erased = 1")
      .bind(from, until).first<number>("n") ?? 0;
    return { stops: page.map(({ email, at, said_to }) => ({ email, at, said_to })), mark: `dial:${until}`, more, address_unknown };
  }

  /** Why a letter to this person must not go, as the delivery records it, or null. Covers their merged addresses. */
  async refusal(email: string): Promise<string | null> {
    await this.gather();
    const address = spelled(email);
    const others = (await this.db.prepare("SELECT email FROM client_aliases WHERE client_id = (SELECT client_id FROM client_aliases WHERE email = ?)")
      .bind(address).all<{ email: string }>()).results.map(row => spelled(row.email));
    const addresses = [...new Set([address, ...others])];
    const known = JSON.stringify([...addresses, ...await Promise.all(addresses.map(item => oneWay(item, this.secret)))]);
    const standing = async () => {
      const stop = await this.db.prepare("SELECT stopped_at AS at, said_to FROM letter_stops WHERE lifted_at IS NULL AND address IN (SELECT value FROM json_each(?)) ORDER BY stopped_at LIMIT 1")
        .bind(known).first<{ at: string; said_to: string }>();
      return stop ? `letter_stopped:${stop.at} ${stop.said_to}` : null;
    };
    const here = await standing();
    if (here || !this.relay) return here;
    // Without an answer the letter goes on: the relay still refuses it itself.
    const answer = await this.relay.ask(addresses);
    if ("problem" in answer || !answer.stopped.size) return null;
    await this.learn(answer.stopped);
    // A yes given here later stands here, but the relay keeps the stop.
    return await standing() ?? "business_mail_recipient_opted_out";
  }

  private learn(stopped: ReadonlyMap<string, string | null>) {
    const now = new Date().toISOString();
    return this.record([...stopped].map(([email, at]) => ({ email, at: at ?? now, said_to: relayWords, told: true, sure: at !== null })));
  }

  /** The relay refused mail because this person said stop to the company. */
  async refusedByRelay(email: string) {
    const address = spelled(email), answer = await this.relay?.ask([address]);
    await this.learn(new Map([[address, answer && "stopped" in answer ? answer.stopped.get(address) ?? null : null]]));
  }

  /** The scheduled pass: tells the relay what it does not know yet, and tries again next time when it does not answer.
   * A current teammate is left out. The relay never takes a stop back, and it would then refuse their work notices too. */
  async tellRelay() {
    if (!this.relay) return;
    await this.gather();
    const untold = (await this.db.prepare(`SELECT position, address AS email, stopped_at AS at FROM letter_stops
      WHERE told_at IS NULL AND lifted_at IS NULL AND erased = 0
        AND NOT EXISTS (SELECT 1 FROM operators WHERE normalized_email = address AND removed_at IS NULL)
      ORDER BY position LIMIT ?`).bind(STOPS_AT_ONCE).all<{ position: number; email: string; at: string }>()).results;
    if (!untold.length || "problem" in await this.relay.tell(untold)) return;
    await this.db.prepare("UPDATE letter_stops SET told_at = ? WHERE position IN (SELECT value FROM json_each(?))")
      .bind(new Date().toISOString(), JSON.stringify(untold.map(row => row.position))).run();
  }

  /** Stops without a blocked address of their own, newest first, for the owner to see and lift. */
  async list(limit = 200) {
    return (await this.db.prepare(`SELECT position, address AS email, stopped_at AS at, said_to AS saidTo FROM letter_stops s
      WHERE lifted_at IS NULL AND erased = 0 AND NOT EXISTS (SELECT 1 FROM blocked_address_rules r WHERE r.kind = 'email' AND r.value = s.address)
      ORDER BY position DESC LIMIT ?`).bind(limit).all<{ position: number; email: string; at: string; saidTo: string }>()).results;
  }

  /** The owner's yes to mail for this person. */
  async lift(position: number) {
    return (await this.db.prepare("UPDATE letter_stops SET lifted_at = ? WHERE position = ? AND lifted_at IS NULL").bind(new Date().toISOString(), position).run()).meta.changes === 1;
  }

  /** Taking an exact address off the block list is that yes too. */
  async removeRule(id: string) {
    await this.gather();
    const rule = await this.db.prepare("SELECT value FROM blocked_address_rules WHERE id = ? AND kind = 'email'").bind(id).first<{ value: string }>();
    const remove = this.db.prepare("DELETE FROM blocked_address_rules WHERE id = ?").bind(id);
    const address = rule && spelled(rule.value);
    const results = await this.db.batch(address ? [this.db.prepare("UPDATE letter_stops SET lifted_at = ? WHERE address IN (?, ?) AND lifted_at IS NULL")
      .bind(new Date().toISOString(), address, await oneWay(address, this.secret)), remove] : [remove]);
    return results.at(-1)!.meta.changes === 1;
  }

  /** What an erased person's stop leaves behind: the same place in the list, without the address or where they said it. */
  async erasedRow(email: string) {
    await this.gather();
    const address = spelled(email);
    const row = await this.db.prepare("SELECT position, stopped_at, lifted_at, told_at FROM letter_stops WHERE address = ?")
      .bind(address).first<{ position: number; stopped_at: string; lifted_at: string | null; told_at: string | null }>();
    return row && { address, statement: { sql: "INSERT OR REPLACE INTO letter_stops(position, address, erased, stopped_at, said_to, lifted_at, told_at) VALUES(?, ?, 1, ?, '', ?, ?)",
      params: [row.position, await oneWay(address, this.secret), row.stopped_at, row.lifted_at, row.told_at] } };
  }
}
