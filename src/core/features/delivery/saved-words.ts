import { editableCorrespondenceTemplates, namedVariables, type CorrespondenceConfig } from "../../shared/correspondence";

export type ClientMailKind = "confirmation" | "reschedule" | "cancellation";
/** Which booking a mail is about, and the event type it has after the change. */
export type WordsOf = { eventTypeId: string | null; bookingId: string | null };

/** The words a business saved for its mail, as saved. A booking keeps its own when its event type has none. */
export function savedWords(binding: D1Database, { eventTypeId, bookingId }: WordsOf) {
  return binding.prepare(`SELECT COALESCE((SELECT templates_json FROM event_correspondence WHERE event_type_id=?),
    (SELECT templates_json FROM booking_correspondence WHERE booking_id=?)) AS config`).bind(eventTypeId, bookingId).first<string | null>("config");
}

/** What the client's mail names, by template variable, when it goes out in a business's saved words. Undefined for Dial's own. */
export async function clientMailNames(binding: D1Database, of: WordsOf, kind: ClientMailKind): Promise<ReadonlySet<string> | undefined> {
  const saved = await savedWords(binding, of);
  if (saved === null) return undefined;
  const config = JSON.parse(saved) as CorrespondenceConfig, written = editableCorrespondenceTemplates(config);
  const names = [...namedVariables(written[`${kind}Subject`]), ...namedVariables(written[`${kind}Body`])].map(name => name.startsWith("answer.") ? "answers" : name);
  // A body the business left alone is the default one, which also lists the answers.
  return new Set(config.templates[`${kind}Body`] ? names : [...names, "answers"]);
}
