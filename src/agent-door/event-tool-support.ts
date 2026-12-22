import { requireNativeTargets } from "./scheduling-access";
import { z } from "zod";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { AppServices } from "../core/app/services";
import type { EventTypeRecord } from "../core/features/event-types/repository";
import { external, live, nativeTool, objectOutput, standard, type ClassAndFacts, type ToolContext } from "./native-tool";
import { missingEvent } from "./refusals";

export const eventIdInput = z.object({ id: z.string().length(26) }).strict();
export const eventRecord = async (services: AppServices, id: string) => {
  const event = await services.eventTypes.getEventType(id);
  if (!event) throw missingEvent();
  return event;
};

export function eventChangeClasses(events: EventTypeRecord[], destructive = false): ClassAndFacts[] {
  const published = events.filter(event => event.status === "published");
  const changes = published.length ? [live("Dial booking pages"), external(published.length, "public")] : destructive ? [] : standard();
  return destructive ? [...changes, { class: "destructive", facts: { measure: events.length } }] : changes;
}

type EventWrite<T extends z.ZodType<{ id: string }>> = {
  input: T;
  name: string;
  title: string;
  description: string;
  clauses: string[];
  run(args: z.output<T>, ctx: ToolContext): ReturnType<ToolDefinition["run"]>;
  items(args: z.output<T>, event: EventTypeRecord): string[] | Promise<string[]>;
  affected?(args: z.output<T>, ctx: ToolContext): Promise<EventTypeRecord[]>;
  /** Judges the change itself, for one that is lighter work than any other change of a published page. */
  changeClasses?(args: z.output<T>, events: EventTypeRecord[], ctx: ToolContext): Promise<ClassAndFacts[]>;
  publicWrite?: boolean;
  destructive?: boolean;
};

/** All event mutations name their current native target and use its persisted revision. */
export function eventWrite<T extends z.ZodType<{ id: string }>>(services: AppServices, definition: EventWrite<T>): ToolDefinition {
  const { items, affected, changeClasses, publicWrite, destructive, ...tool } = definition;
  return nativeTool({
    ...tool, scope: "dial:write", readOnly: false, outputSchema: objectOutput,
    ...(affected ? { authorize: async (args: z.output<T>, ctx: ToolContext) => {
      await requireNativeTargets(ctx.db, await affected(args, ctx));
    } } : {}),
    classes: publicWrite ? ["live", "external"] : destructive ? ["live", "external", "destructive"] : ["standard", "live", "external"],
    target: async args => ({ kind: "event", id: (await eventRecord(services, String(args.id))).id }),
    revisionType: "string",
    revision: async args => (await eventRecord(services, args.id)).updatedAt,
    classify: async (args, ctx) => {
      const targets = affected ? await affected(args, ctx) : [await eventRecord(services, args.id)];
      if (changeClasses) return changeClasses(args, targets, ctx);
      return publicWrite ? [live("Dial booking pages"), external(1, "public")] : eventChangeClasses(targets, destructive);
    },
    summary: async args => {
      const event = await eventRecord(services, args.id);
      return { target: { id: event.id, name: event.title }, items: await items(args, event) };
    },
  });
}

/** An event's address is one event's across everybody here. Say so before anyone is asked to approve the change. */
export async function requireFreeSlug(services: AppServices, slug: string, handle?: string, own?: string) {
  const events = await services.eventTypes.listEventTypes(), used = events.find(event => event.slug === slug && event.id !== own);
  if (!used) return;
  const taken = new Set(events.map(event => event.slug)), named = (end: string) => `${slug.slice(0, 80 - end.length - 1)}-${end}`;
  let free = named(handle ?? "2");
  for (let count = 2; taken.has(free) || free.length > 80; count++) free = named(String(count));
  throw new ToolRefusal("slug_taken", `The address "${slug}" already belongs to another event type here${used.person ? ` (${used.person.name}'s)` : ""}. Nothing was ${own ? "changed" : "made"}.`, {
    field: "slug", usedBy: { eventTypeId: used.id, title: used.title }, freeSlug: free, next: `Call again with a free slug, such as "${free}".`,
  });
}

/** The store keeps an address to one event, so a change that lost a race to it did nothing either. */
export async function withFreeSlug<T>(services: AppServices, slug: string, handle: string | undefined, own: string | undefined, work: Promise<T>): Promise<T> {
  try { return await work; }
  catch (error) {
    if (/UNIQUE constraint failed: event_types\.slug/.test(`${error} ${error instanceof Error ? error.cause : ""}`)) await requireFreeSlug(services, slug, handle, own);
    throw error;
  }
}

export async function validateEventQuestions(services: AppServices, id: string, questions: EventTypeRecord["questions"]) {
  const config = await services.correspondence.read(id);
  if (config && !services.correspondence.validateQuestions(config, questions).success) {
    throw new ToolRefusal("template_question_in_use", "An invitation or email template still uses this question.", {
      next: "Remove the reference with dial.event.save_correspondence before deleting the question or making its calendar answer private.",
    });
  }
}

/** Editing weekly hours through an event also edits every event bound to its schedule. */
export async function recurringTargets(services: AppServices, id: string) {
  const event = await eventRecord(services, id);
  const schedule = await services.namedSchedules.forEvent(id);
  if (!schedule) return [event];
  const hours = await services.yourHours.read(event.person?.id ?? null);
  const uses = schedule.isDefault ? "yours" : schedule.id;
  const ids = new Set(hours.events.filter(item => item.uses === uses).map(item => item.id));
  return (await services.eventTypes.listEventTypes()).filter(item => ids.has(item.id));
}
