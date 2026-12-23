import { clientMailNames, type ClientMailKind, type WordsOf } from "../delivery/mail";
import { PublicAbuseRepository } from "../public-abuse";

/** Whether the host's reason stays out of the client's mail: their address is stopped, or the business's saved words do not name {message}. */
export async function reasonUntold(binding: D1Database, email: string, of: WordsOf, kind: ClientMailKind) {
  const [stopped, names] = await Promise.all([new PublicAbuseRepository(binding).contactStopped(email), clientMailNames(binding, of, kind)]);
  return stopped || names !== undefined && !names.has("message");
}
