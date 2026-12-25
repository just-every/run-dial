import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import type { Member, SharedPageRecord } from "../core/features/shared-pages";
import { without } from "../core/shared/without";
import { eventIdInput } from "./event-tool-support";
import { external, live, nativeTool, objectOutput, standard } from "./native-tool";

const id = eventIdInput.shape.id, address = z.string().regex(/^[a-z0-9-]+$/).max(80);
const pageInput = z.object({
  id: id.optional().describe("An existing page to replace. Leave out to make a new one."),
  handle: address.describe("First part of the address: the business, not a person's handle."), slug: address,
  name: z.string().trim().min(1).max(120).describe("The business name customers see until the booking has its person."),
  title: z.string().trim().min(1).max(160), description: z.string().trim().max(2000),
  eventTypeIds: z.array(id).min(1).max(25).describe("One event type of each person who can take these bookings. One is enough while only one person is left."),
}).strict();
const publicPage = () => [live("Dial shared booking page"), external(1, "public")];
const pageMissing = () => new ToolRefusal("not_found", "There is no shared page with this id.", { next: "Read the pages with dial.shared_pages.list." });

/** One public page over several people's events (TEAM-003 at its simplest). */
export function sharedPageTools({ sharedPages }: AppServices): ToolDefinition[] {
  const projection = (origin: string, page: SharedPageRecord, members: Member[]) => ({ ...without(page, "eventTypeIds"), bookingUrl: `${origin}/book/${page.handle}/${page.slug}`,
    people: members.map(({ event, profile, issues }) => ({ eventTypeId: event.id, handle: profile.handle, name: profile.name, offered: issues.length === 0, issues })) });
  return [
    nativeTool({
      name: "dial.shared_pages.list", title: "List shared booking pages", description: "List each page that offers several people's times, with its address and who is on it. issues says why a person is not offered on it now.",
      scope: "dial:read", readOnly: true, input: z.object({}).strict(), outputSchema: objectOutput,
      classes: ["standard"], clauses: ["TEAM-003"], classify: () => standard(),
      run: async (_args, { origin }) => ({ result: { pages: await Promise.all((await sharedPages.pages.list()).map(async page => projection(origin, page, await sharedPages.members(page.eventTypeIds)))) } }),
    }),
    nativeTool({
      name: "dial.shared_pages.save", title: "Save a shared booking page", description: "Make or replace one public page over several people's event types. It offers a time when at least one person is free and gives the booking to exactly one: of those free, the one with the fewest bookings ahead. dial.bookings.read shows why in the booking's history. The event types need the same durations, questions and change policy, one fixed location each, and no price, approval, guests or group seats. Publish each event type too; each person's own page keeps working. A customer who moves a booking stays with the same person. Customers book on the page itself; to book for one, call dial.availability.slots and dial.bookings.create with one person's event type, not the page's id. When someone is away or leaves, the page goes on with whoever is left, even one person, so keep it open.",
      scope: "dial:write", readOnly: false, input: pageInput, outputSchema: objectOutput,
      classes: ["live", "external"], clauses: ["TEAM-003"], classify: publicPage,
      revisionType: "string", revision: async args => args.id ? (await sharedPages.pages.get(args.id))?.updatedAt ?? null : null,
      summary: async args => ({ target: { ...(args.id ? { id: args.id } : {}), name: args.name }, items: [`Publish shared page at /book/${args.handle}/${args.slug}`, `Name: ${args.name}`, `Title: ${args.title}`, `Description: ${args.description}`,
        ...(await sharedPages.members([...new Set(args.eventTypeIds)].sort())).map(({ event, profile }) => `Books ${profile.name}: ${event.title}, ${event.durationMinutes} minutes`)] }),
      async run({ id: pageId, ...input }, { origin }) {
        if (pageId && !await sharedPages.pages.get(pageId)) throw pageMissing();
        const members = await sharedPages.members([...new Set(input.eventTypeIds)].sort()),people = new Set(members.map(({ profile }) => profile.id));
        if (members.length !== input.eventTypeIds.length || people.size !== members.length) throw new ToolRefusal("one_event_each", "A shared page needs one existing event type from each person.", {
          people: members.map(({ event, profile }) => ({ eventTypeId: event.id, handle: profile.handle })), next: "Read each person's event types with dial.event.list, then name one for each person.",
        });
        const wrong = members.map(({ event, profile, issues }) => ({ eventTypeId: event.id, handle: profile.handle, issues: issues.filter(issue => issue !== "not_published") })).filter(({ issues }) => issues.length);
        if (wrong.length) throw new ToolRefusal("events_do_not_match", "These event types cannot stand behind one page.", {
          eventTypes: wrong, next: "Change them to the same durations, questions and policy (each question with the same key, wording and choices, in the same order) with one fixed location and no price, approval, guests or group seats, then save again.",
        });
        const page = await sharedPages.pages.save(input, pageId).catch(error => {
          if (/person_handle_taken|teams\.handle/.test(String(error))) throw new ToolRefusal("handle_taken", "This address already belongs to a person or another shared page.", { next: "Choose a different handle or slug." });
          throw error;
        });
        return { result: projection(origin, page, members) };
      },
    }),
    nativeTool({
      name: "dial.shared_pages.remove", title: "Close a shared booking page", description: "Close the page's address for good. Not needed when a person leaves: the page goes on with the others. A visitor of a closed page is shown the people whose own page is open. Bookings made through it, the people and their own pages stay. dial.shared_pages.save makes it again.",
      scope: "dial:write", readOnly: false, input: z.object({ id }).strict(), outputSchema: objectOutput,
      classes: ["live", "external"], clauses: ["TEAM-003"], classify: publicPage,
      revisionType: "string", revision: async args => (await sharedPages.pages.get(args.id))?.updatedAt ?? null,
      summary: async args => ({ target: { id: args.id, name: (await sharedPages.pages.get(args.id))?.name ?? "Shared page" }, items: ["Close the page's address", "Keep its bookings and each person's own page"] }),
      async run(args) {
        if (!await sharedPages.pages.get(args.id)) throw pageMissing();
        await sharedPages.pages.close(args.id);
        return { result: { id: args.id, removed: true } };
      },
    }),
  ];
}
