import { newNoAddress, noAddress } from "../../shared/no-address";
import { foldEmail } from "../erasure";
import { foldBookingSearch } from "./search/case-fold.mjs";

/** How a number is kept when the desk wrote it down and the event asks for none. The same search finds it. */
export const deskPhone = { key: "client_phone", label: "Telephone number", kind: "phone" as const };

/** The last telephone number Dial holds for each client, by the address or reference the client goes by now. */
export async function phonesOf(db: D1Database, clients: string[]) {
  if (!clients.length) return new Map<string, string>();
  const rows = await db.prepare(`WITH own AS (SELECT value AS client,value AS email FROM json_each(?1)
      UNION SELECT c.email,a.email FROM client_profiles c JOIN client_aliases a ON a.client_id=c.id WHERE c.email IN (SELECT value FROM json_each(?1)))
    SELECT own.client,coalesce(json_extract(p.value_json,'$'),b.location_value) AS phone,max(b.created_at) AS latest
    FROM own JOIN bookings b ON b.invitee_email_folded=own.email
    LEFT JOIN booking_answers p ON p.booking_id=b.id AND p.question_kind='phone' AND p.value_json<>'""'
    WHERE p.id IS NOT NULL OR b.location_type='invitee_phone' GROUP BY own.client`)
    .bind(JSON.stringify(clients)).all<{ client: string; phone: string }>();
  return new Map(rows.results.map(({ client, phone }) => [client, phone]));
}

/** A client who already has the name a booking was asked for. */
export type SameName = { client: string; name: string; phone: string | null; visits: number; lastVisit: string };

async function clientsNamed(db: D1Database, name: string): Promise<SameName[]> {
  const { results } = await db.prepare(`SELECT coalesce(c.email,b.invitee_email_folded) AS client,b.invitee_name AS name,count(*) AS visits,max(o.start_at) AS lastVisit
    FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id
    LEFT JOIN client_aliases a ON a.email=b.invitee_email_folded LEFT JOIN client_profiles c ON c.id=a.client_id
    WHERE b.invitee_name_folded=? GROUP BY 1 ORDER BY lastVisit DESC,client LIMIT 10`)
    .bind(foldBookingSearch(name.trim())).all<Omit<SameName, "phone">>();
  const phones = await phonesOf(db, results.map(({ client }) => client));
  return results.map(row => ({ ...row, phone: phones.get(row.client) ?? null }));
}

export type DeskClient =
  | { kind: "client"; email: string; phone?: string }
  | { kind: "client_unclear"; sameName: SameName[] }
  | { kind: "unknown_client" };

/** Whom the desk means. An address names a person, and so does the reference of a client without one. A name alone
 * never joins two people: when somebody already has it, the desk says which one it is, or that this is a new client. */
export async function deskClient(db: D1Database, { name, email, newClient }: { name: string; email: string; newClient?: boolean }): Promise<DeskClient> {
  const given = email.trim();
  if (!given) {
    const sameName = newClient ? [] : await clientsNamed(db, name);
    return sameName.length ? { kind: "client_unclear", sameName } : { kind: "client", email: newNoAddress() };
  }
  const reference = foldEmail(given);
  if (!noAddress(reference)) return { kind: "client", email: given };
  // A reference stays good after the client gave an address, and an erased client's reference brings nobody back.
  const known = await db.prepare(`SELECT coalesce((SELECT c.email FROM client_aliases a JOIN client_profiles c ON c.id=a.client_id WHERE a.email=?1),
    (SELECT invitee_email_folded FROM bookings WHERE invitee_email=?1 LIMIT 1)) AS email`).bind(reference).first<{ email: string | null }>();
  if (!known?.email) return { kind: "unknown_client" };
  return { kind: "client", email: known.email, phone: (await phonesOf(db, [known.email])).get(known.email) };
}
