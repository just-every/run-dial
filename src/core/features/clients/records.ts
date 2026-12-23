import { createId, nowIso } from "../../shared/ids";
import { noAddress } from "../../shared/no-address";
import { remindersOff } from "../../shared/set-aside-mail";
import { foldEmail } from "../erasure";
import { clientExistsSql } from "./participation";

export type ClientProfile = { id: string; email: string; revision: number; remindersOffAt: string | null };
/** The bookings of a set of addresses, each still coming and not cancelled. */
const comingSql = `SELECT b.id FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id
  WHERE b.invitee_email_folded IN(SELECT value FROM json_each(?)) AND b.state<>'cancelled' AND o.start_at>?`;
export type ClientMergePreparer = {
  id: string;
  label: string;
  approvers: readonly { id: string; name: string }[];
};
export class ClientRecords {
  constructor(private readonly db: D1Database) {}
  async profile(email: string) { return this.db.prepare("SELECT c.id,c.email,c.revision,c.reminders_off_at AS remindersOffAt FROM client_profiles c JOIN client_aliases a ON a.client_id=c.id WHERE a.email=?").bind(foldEmail(email)).first<ClientProfile>(); }
  async addresses(email: string) {
    const profile = await this.profile(email);
    return profile ? (await this.db.prepare("SELECT email FROM client_aliases WHERE client_id=? ORDER BY email").bind(profile.id).all<{ email: string }>()).results.map(row => row.email) : [foldEmail(email)];
  }
  async details(email: string) {
    const profile = await this.profile(email);
    if (!profile) return { email: foldEmail(email), aliases: [foldEmail(email)], remindersOffAt: null, notes: [], fields: [] };
    const [aliases, notes, fields] = await Promise.all([
      this.addresses(email),
      this.db.prepare("SELECT n.id,n.body,n.operator_id AS operatorId,coalesce(o.display_name,'') AS author,n.created_at AS createdAt FROM client_notes n LEFT JOIN oa_operators o ON o.id=n.operator_id WHERE n.client_id=? ORDER BY n.created_at,n.id").bind(profile.id).all<{id:string;body:string;operatorId:string;author:string;createdAt:string}>(),
      this.db.prepare("SELECT id,label,value FROM client_fields WHERE client_id=? ORDER BY created_at,id").bind(profile.id).all<{id:string;label:string;value:string}>(),
    ]);
    return { email: profile.email, aliases, remindersOffAt: profile.remindersOffAt, notes: notes.results, fields: fields.results };
  }
  private async known(email: string) { return Boolean((await this.db.prepare(`SELECT ${clientExistsSql} AS known`).bind(JSON.stringify(await this.addresses(email))).first<{known:number}>())?.known); }
  private existenceGuard(addresses: string[]) { return this.db.prepare(`SELECT CASE WHEN ${clientExistsSql} THEN 1 ELSE abs(-9223372036854775808) END`).bind(JSON.stringify(addresses)); }
  private profileStatements(email: string, id: string, now: string) {
    return [this.db.prepare("INSERT INTO client_profiles(id,email,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(email) DO NOTHING").bind(id,email,now,now),
      this.db.prepare("INSERT INTO client_aliases(email,client_id,created_at,updated_at) SELECT ?,id,?,? FROM client_profiles WHERE email=? ON CONFLICT(email) DO NOTHING").bind(email,now,now,email)];
  }
  private guard(addresses: string[]) { return this.db.prepare("SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM person_erasure_locks WHERE email IN(SELECT value FROM json_each(?))) THEN 1 ELSE abs(-9223372036854775808) END").bind(JSON.stringify(addresses)); }
  async add(email: string, input: { body: string; operatorId: string } | { label: string; value: string }) {
    email = foldEmail(email);
    if (!await this.known(email)) return null;
    const profile = await this.profile(email), id = createId(), now = nowIso(), clientId = profile?.id ?? createId();
    const addresses = await this.addresses(email);
    const statements = [this.guard(addresses), this.existenceGuard(addresses), ...(!profile ? this.profileStatements(email,clientId,now) : [])];
    const client = "(SELECT client_id FROM client_aliases WHERE email=?)";
    if ("body" in input) statements.push(this.db.prepare(`INSERT INTO client_notes(id,client_id,body,operator_id,created_at,updated_at) VALUES(?,${client},?,?,?,?)`).bind(id,email,input.body,input.operatorId,now,now));
    else statements.push(this.db.prepare(`INSERT INTO client_fields(id,client_id,label,value,created_at,updated_at) SELECT ?,${client},?,?,?,? WHERE (SELECT count(*) FROM client_fields WHERE client_id=${client})<20`).bind(id,email,input.label,input.value,now,now,email));
    statements.push(this.db.prepare(`UPDATE client_profiles SET revision=revision+1,updated_at=? WHERE id=${client}`).bind(now,email));
    const result = await this.db.batch(statements);
    return result[statements.length - 2].meta.changes ? id : null;
  }
  /** Edits (body) or removes (no body) one note of the client the address belongs to; false when it is not theirs. */
  async changeNote(email: string, noteId: string, body?: string) {
    email = foldEmail(email);
    const profile = await this.profile(email);
    if (!profile) return false;
    const now = nowIso(), owned = "client_id=? AND id=?";
    const statements = [this.guard(await this.addresses(email)), this.db.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM client_notes WHERE ${owned}) THEN 1 ELSE abs(-9223372036854775808) END`).bind(profile.id, noteId),
      body === undefined ? this.db.prepare(`DELETE FROM client_notes WHERE ${owned}`).bind(profile.id, noteId) : this.db.prepare(`UPDATE client_notes SET body=?,updated_at=? WHERE ${owned}`).bind(body, now, profile.id, noteId),
      this.db.prepare("UPDATE client_profiles SET revision=revision+1,updated_at=? WHERE id=?").bind(now, profile.id)];
    try { await this.db.batch(statements); return true; } catch { return false; }
  }
  /** Reminders still to come for this client's visits, set aside or put back. Those of a time that has moved stay aside. */
  private reminderStatements(addresses: string[], off: boolean, now: string) {
    const own = `kind='reminder' AND json_extract(payload_json,'$.recipientRole')='invitee' AND booking_id IN(${comingSql})
      AND occurrence_id=(SELECT current_occurrence_id FROM bookings WHERE id=delivery_outbox.booking_id)`, whose = [JSON.stringify(addresses), now];
    return off
      ? this.db.prepare(`UPDATE delivery_outbox SET state='failed',last_error_code='${remindersOff}',updated_at=? WHERE state='pending' AND ${own}`).bind(now, ...whose)
      : this.db.prepare(`UPDATE delivery_outbox SET state='pending',last_error_code=NULL,updated_at=? WHERE state='failed' AND last_error_code='${remindersOff}' AND next_attempt_at>? AND ${own}`).bind(now, now, ...whose);
  }
  /** One switch for one client. Confirmations, changes and cancellations go on as before: it is no stop of letters. */
  async setReminders(email: string, wanted: boolean) {
    email = foldEmail(email);
    if (!await this.known(email)) return null;
    const profile = await this.profile(email), addresses = await this.addresses(email), now = nowIso();
    await this.db.batch([this.guard(addresses), this.existenceGuard(addresses), ...(!profile ? this.profileStatements(email, createId(), now) : []),
      this.db.prepare(`UPDATE client_profiles SET reminders_off_at=${wanted ? "NULL" : "?1"},revision=revision+1,updated_at=?1
        WHERE id=(SELECT client_id FROM client_aliases WHERE email=?2) AND reminders_off_at IS ${wanted ? "NOT NULL" : "NULL"}`).bind(now, email),
      this.reminderStatements(addresses, !wanted, now)]);
    return this.details(email);
  }
  /** A client who had no email address gives one. They keep their visits, notes and fields, and the old reference still finds them.
   * An address that is already a client's is never joined on a guess: that may be two people in one household. */
  async giveAddress(reference: string, address: string, operatorId: string, preparer?: ClientMergePreparer) {
    reference = foldEmail(reference); address = foldEmail(address);
    const profile = await this.profile(reference);
    if (profile && !noAddress(profile.email)) return "has_address" as const;
    if (!await this.known(reference)) return "missing" as const;
    if (await this.known(address) || await this.profile(address)) return "address_in_use" as const;
    const now = nowIso(), id = profile?.id ?? createId(), references = await this.addresses(reference);
    await this.db.batch([
      this.guard([...references, address]), this.existenceGuard(references), ...(!profile ? this.profileStatements(reference, id, now) : []),
      this.db.prepare("UPDATE client_profiles SET email=?,revision=revision+1,updated_at=? WHERE id=?").bind(address, now, id),
      this.db.prepare("INSERT INTO client_aliases(email,client_id,created_at,updated_at) VALUES(?,?,?,?)").bind(address, id, now, now),
      this.addressStatement(references, address), this.audit("address_given", operatorId, now, preparer),
    ]);
    return "given" as const;
  }
  /** From here on Dial may write to this client about the visits they already have. */
  private addressStatement(references: string[], address: string) {
    return this.db.prepare("UPDATE bookings SET invitee_email=? WHERE invitee_email_folded IN(SELECT value FROM json_each(?))").bind(address, JSON.stringify(references.filter(noAddress)));
  }
  private audit(action: string, operatorId: string, now: string, preparer?: ClientMergePreparer) {
    return this.db.prepare("INSERT INTO anonymized_audit(id,entity_kind,action,actor_type,actor_id,happened_at,erased_at,reason) VALUES(?,'client',?,?,?,?,?,?)")
      .bind(createId(),action,preparer ? "agent" : "operator",preparer?.id ?? operatorId,now,now,
        preparer ? JSON.stringify({ preparedBy: preparer.label, sponsor: operatorId, approvers: preparer.approvers }) : null);
  }
  async merge(source: string, target: string, operatorId: string, preparer?: ClientMergePreparer) {
    source = foldEmail(source); target = foldEmail(target);
    let [from,to] = await Promise.all([this.profile(source),this.profile(target)]);
    // Whoever has an address keeps it, whichever way round the two were named.
    if (noAddress(to?.email ?? target) && !noAddress(from?.email ?? source)) [source, target, from, to] = [target, source, to, from];
    if (source === target || from && to && from.id === to.id) return "identical" as const;
    if (!await this.known(source) || !await this.known(target)) return "missing" as const;
    const sourceId = from?.id ?? createId(), targetId = to?.id ?? createId(), now = nowIso();
    const sourceAddresses = await this.addresses(source), targetAddresses = await this.addresses(target);
    const addresses = [...sourceAddresses, ...targetAddresses], address = to?.email ?? target;
    await this.db.batch([
      this.guard(addresses),
      this.existenceGuard(sourceAddresses), this.existenceGuard(targetAddresses),
      this.db.prepare("SELECT CASE WHEN coalesce((SELECT client_id FROM client_aliases WHERE email=?),'')=? AND coalesce((SELECT client_id FROM client_aliases WHERE email=?),'')=? THEN 1 ELSE abs(-9223372036854775808) END").bind(source,from?.id ?? "",target,to?.id ?? ""),
      ...(!from ? this.profileStatements(source,sourceId,now) : []), ...(!to ? this.profileStatements(target,targetId,now) : []),
      this.db.prepare("UPDATE client_notes SET client_id=?,updated_at=? WHERE client_id=?").bind(targetId,now,sourceId),
      this.db.prepare("UPDATE client_fields SET client_id=?,updated_at=? WHERE client_id=?").bind(targetId,now,sourceId),
      this.db.prepare("UPDATE client_aliases SET client_id=?,updated_at=? WHERE client_id=?").bind(targetId,now,sourceId),
      // PUBLIC-006: a person who asked to stop stays stopped at every address now known to be theirs.
      ...addresses.filter(address => !noAddress(address)).map(address => this.db.prepare(`INSERT INTO blocked_address_rules(id,kind,value,created_by_operator_id,created_at)
        SELECT ?,'email',?,?,? WHERE EXISTS(SELECT 1 FROM blocked_address_rules WHERE kind='email' AND value IN(SELECT value FROM json_each(?)))
        ON CONFLICT(kind,value) DO NOTHING`).bind(createId(),address,operatorId,now,JSON.stringify(addresses))),
      // A person who asked for no reminders gets none under the joined record either.
      this.db.prepare("UPDATE client_profiles SET reminders_off_at=coalesce(reminders_off_at,(SELECT reminders_off_at FROM client_profiles WHERE id=?)),revision=revision+1,updated_at=? WHERE id=?").bind(sourceId,now,targetId),
      this.db.prepare("DELETE FROM client_profiles WHERE id=?").bind(sourceId),
      ...(from?.remindersOffAt || to?.remindersOffAt ? [this.reminderStatements(addresses, true, now)] : []),
      ...(noAddress(address) ? [] : [this.addressStatement(addresses, address)]),
      this.audit("merged", operatorId, now, preparer),
    ]);
    return "merged" as const;
  }
}
