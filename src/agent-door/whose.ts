import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolContext } from "../../modules/agent-door/types.ts";
import { PeopleRepository } from "../core/features/host-profile/people";
import type { PersonRef } from "../core/shared/people-sql";

/** The argument of every tool that means "the host". */
export const personInput = z.string().trim().min(1).max(80).optional()
  .describe("Whose calendar: an id or handle from dial.people.list. Leave out while one person takes bookings here.");

/** whose: null is the first person. named: set once there are several people, so an answer can say whose it is. */
export type Whose = { whose: PersonRef | null; named?: PersonRef };

/** The door keeps an accepted change with its key until, and after, the owner decides it. A refused one leaves nothing. */
const accepted = async ({ db, agent, idempotencyKey }: Pick<ToolContext, "db" | "agent" | "idempotencyKey">) => idempotencyKey !== null &&
  Boolean(await db.prepare("SELECT 1 FROM agent_door_calls WHERE agent=? AND key=? AND outcome IS NOT NULL").bind(agent.id, idempotencyKey).first());

/** With one person nobody has to be named. With several, a call that names nobody is refused, never guessed.
 * A call accepted while one person was here meant that person: its repeat gets the saved answer, and its approval is carried out. */
export async function resolvePerson(ctx: Pick<ToolContext, "db" | "agent" | "idempotencyKey">, given: unknown, removedToo: boolean): Promise<Whose> {
  const { db } = ctx;
  const everyone = await new PeopleRepository(db).list(), here = everyone.filter(person => !person.removedAt);
  const people = here.map(({ id, handle, name, timezone }) => ({ id, handle, name, timezone }));
  if (given === undefined) {
    if (here.length < 2 || await accepted(ctx)) return { whose: null };
    throw new ToolRefusal("person_required", "Several people take bookings here, so this call must say whose it is.", {
      people, next: "Repeat the call with person set to one of these ids or handles. If you were not told whose it is, ask.",
    });
  }
  const person = everyone.find(({ id, handle }) => id === given || handle === given);
  if (!person) throw new ToolRefusal("person_not_found", "Nobody here has this id or handle.", {
    people, next: "Use an id or handle from this list.",
  });
  if (person.removedAt && !removedToo) throw new ToolRefusal("person_removed", "This person no longer takes bookings here. Their past bookings and reports can still be read.", {
    people, next: "Bring them back with dial.people.add and the same handle, or name someone in this list.",
  });
  const named = { id: person.id, handle: person.handle, name: person.name };
  return { whose: person.first ? null : named, ...(here.length > 1 || person.removedAt ? { named } : {}) };
}
