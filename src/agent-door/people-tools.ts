import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import type { ProfileInput } from "../core/features/host-profile";
import { businessCountrySchema } from "../core/shared/phone";
import { ianaTimeZoneSchema } from "../core/shared/scheduling";
import { external, live, nativeTool, objectOutput, required, standard } from "./native-tool";
import { personInput } from "./whose";

// The profile route does not export its schema; these are its same native field limits.
const profileInput = z.object({
  handle: z.string().regex(/^[a-z0-9-]+$/).max(80),
  name: z.string().min(1).max(120),
  title: z.string().min(1).max(180),
  biography: z.string().min(1).max(2000),
  timezone: ianaTimeZoneSchema,
  focusAreas: z.array(z.object({ label: z.string().min(1).max(40) }).strict()).max(6),
  socialProof: z.array(z.object({ quote: z.string().min(1).max(280), attribution: z.string().min(1).max(120) }).strict()).max(3),
}).strict();
const country = businessCountrySchema.nullable().optional().describe("The business's country as a two-letter code, such as AU. Clients' local phone numbers are read as that country's. Leave it out to keep what is saved; null returns to the host timezone's country. Never shown publicly.");

const noticeEmail = z.string().trim().email().max(320).nullable().optional().describe("Where Dial emails this person about their own bookings, changes, cancellations and reminders, in the same words as the hosts get. Leave it out to keep what is saved; null stops that mail. Never shown publicly. The first person gets this mail as this Dial's operator, so has none here.");
const noticeText = (address: string | null | undefined) => address === undefined ? [] : [address ? `Email them about their own bookings at ${address}` : "Send them no mail about their bookings"];

const publicText = (args: ProfileInput) => [
  `Publish profile at /book/${args.handle}`, `Name: ${args.name}`, `Title: ${args.title}`, `Biography: ${args.biography}`,
  `Host timezone: ${args.timezone}`, ...(args.country === undefined ? [] : [args.country ? `Read local phone numbers as ${args.country} numbers` : "Read local phone numbers by the host timezone"]), `Focus areas: ${args.focusAreas.map(area => area.label).join(", ") || "none"}`,
  ...(args.socialProof.length ? args.socialProof.map(item => `Quote: “${item.quote}”, ${item.attribution}`) : ["Quotes from clients: none"]),
];
const publicProfile = () => [live("Dial public profile and booking timezone"), external(1, "public")];
const handleTaken = () => new ToolRefusal("handle_taken", "Another person here already has this page address.", {
  next: "Check the handles with dial.people.list and choose a different one.",
});
/** The store itself keeps a page address to one person, whichever of them is saved last. */
const unlessTaken = <T>(work: Promise<T>) => work.catch(error => {
  if (/person_handle_taken|api_hosts\.handle/.test(String(error))) throw handleTaken();
  throw error;
});

/** The people who take bookings in this Dial, and the public profile of each. */
export function peopleTools(services: AppServices): ToolDefinition[] {
  const { hostProfile } = services;
  return [
    nativeTool({
      name: "dial.profile.get", title: "Read host profile", description: "Read a person's native public profile, or null before setup. phoneNumbers says which country's local phone numbers clients can write, what says so (profile, timezone or default) and an example. When its country is null, only numbers with + and a country code are read until dial.profile.save sets country.",
      scope: "dial:read", readOnly: true, input: z.object({ person: personInput }).strict(), outputSchema: { anyOf: [objectOutput, { type: "null" }] },
      classes: ["standard"], clauses: ["PROFILE-001", "PROFILE-002"], classify: () => standard(),
      run: async (_args, { whose }) => {
        const profile = await hostProfile.getProfile({ person: whose ?? undefined }) ?? null;
        return { result: profile && whose ? { ...profile, noticeEmail: (await hostProfile.people.mailbox(whose.id))?.email ?? null } : profile };
      },
    }),
    nativeTool({
      name: "dial.profile.save", title: "Save host profile", description: "Replace a person's public profile text, page address and timezone using the native profile writer. An old page address stops working when handle changes. country is the whole business's and is set on the first person. noticeEmail is where an added person hears about their own bookings. To add someone, use dial.people.add.",
      scope: "dial:write", readOnly: false, input: profileInput.extend({ person: personInput, country, noticeEmail }), outputSchema: objectOutput,
      classes: ["live", "external"], clauses: ["PROFILE-001", "PROFILE-002", "AVAIL-005"], classify: publicProfile,
      revisionType: "string", revision: async (_args, { whose }) => (await hostProfile.getProfile({ person: whose ?? undefined }))?.updatedAt ?? null,
      summary: async (args, { whose }) => {
        const profile = await hostProfile.getProfile({ person: whose ?? undefined });
        return { target: profile ? { id: profile.id, name: profile.name } : { name: "Host profile" }, items: [...publicText(args), ...noticeText(args.noticeEmail)] };
      },
      run: async ({ noticeEmail: address, ...profile }, { whose }) => {
        if (!whose && address !== undefined) throw new ToolRefusal("added_people_only", "The first person is emailed about bookings as this Dial's operator. Nothing was changed.", {
          next: "Leave noticeEmail out here. An operator changes their own booking mail with dial.delivery.preferences_update.",
        });
        if (whose && profile.country !== undefined) throw new ToolRefusal("first_person_only", "The country belongs to the whole business and is kept on the first person's profile.", {
          next: "Save country with dial.profile.save for the first person in dial.people.list, and leave it out here.",
        });
        const saved = required(await unlessTaken(whose ? hostProfile.people.save(whose.id, profile) : hostProfile.saveProfile(profile)));
        if (!whose) return { result: saved };
        if (address !== undefined) await hostProfile.people.setNoticeEmail(whose.id, address);
        return { result: { ...saved, noticeEmail: (await hostProfile.people.mailbox(whose.id))?.email ?? null } };
      },
    }),
    nativeTool({
      name: "dial.people.list", title: "List the people who take bookings", description: "List everyone with a booking page in this Dial, with id, handle, time zone and page. Pass an id or handle as person to the tools that work for one person. first marks the owner of the connected calendar. noticeEmail is where Dial emails an added person about their own bookings: null means that it tells them nothing. removedAt marks someone who left; their past bookings and reports stay readable.",
      scope: "dial:read", readOnly: true, input: z.object({}).strict(), outputSchema: objectOutput,
      classes: ["standard"], clauses: ["TEAM-001"], classify: () => standard(),
      run: async (_args, ctx) => ({ result: { people: (await hostProfile.people.list()).map(person => ({ ...person,
        bookingPage: person.removedAt ? null : `${ctx.origin}/book/${person.handle}` })) } }),
    }),
    nativeTool({
      name: "dial.people.add", title: "Add a person who takes bookings", description: "Add a second or later person with a page, time zone, hours, time off, event types and bookings of their own. One person's bookings and time off never change another's free times. They get no sign-in and no connected calendar: Dial checks only their Dial bookings and hours. Give noticeEmail so that Dial emails them about their own bookings, as it emails this Dial's operators about everyone's. Without it nobody but you tells them. The handle of someone removed brings them back with their events as drafts to publish again and without their old noticeEmail. The first person needs a profile first.",
      scope: "dial:write", readOnly: false, input: profileInput.extend({ noticeEmail }), outputSchema: objectOutput,
      classes: ["live", "external"], clauses: ["TEAM-001", "PROFILE-001"], classify: publicProfile,
      summary: args => ({ target: { name: args.name }, items: [...publicText(args), ...noticeText(args.noticeEmail)] }),
      async run({ noticeEmail: address, ...args }) {
        if (!await hostProfile.getProfile()) throw new ToolRefusal("profile_required", "The first person has no profile yet.", {
          next: "Save the first person's profile with dial.profile.save, then add the next.",
        });
        const person = await unlessTaken(hostProfile.people.add(args));
        if (!person) throw handleTaken();
        if (address !== undefined) await hostProfile.people.setNoticeEmail(person.id, address);
        const told = (await hostProfile.people.mailbox(person.id))?.email ?? null;
        return { result: { ...person, noticeEmail: told, next: (told ? "" : "Dial has no address for them, so it tells them nothing about their bookings: ask for one and save it as noticeEmail with dial.profile.save. ") + "Name this person in every call for them. Add an event with dial.event.create: their first starts their hours at Monday to Friday 09:00–17:00 in their time zone, unless days off were saved before it. Change those with dial.availability.get_hours and save_schedule, then publish each event. Calls for the first person now need person too." } };
      },
    }),
    nativeTool({
      name: "dial.people.remove", title: "Remove a person who takes bookings", description: "Take down a person's page and event types and revoke their open booking links. Refused while they still have future bookings, waiting approvals or payments in progress, which are listed: give those to someone else with dial.bookings.reschedule and toEventTypeId, or cancel them, first. Before that, close their diary from the day after their last day with dial.availability.save_closures and a long timeOff, so nobody books them past it; disabling their event types would also end the days they still work. A shared page they were on goes on with whoever is left: do not close it. Past bookings and reports stay. dial.people.add with the same handle brings them back.",
      scope: "dial:write", readOnly: false, input: z.object({ person: personInput.unwrap() }).strict(), outputSchema: objectOutput,
      // An approved removal is carried out once and then read back by the agent's own repeat of the call.
      removedToo: true,
      classes: ["live", "external"], clauses: ["TEAM-001"], classify: publicProfile,
      revisionType: "string", revision: async (_args, { whose }) => (await hostProfile.getProfile({ person: whose ?? undefined }))?.updatedAt ?? null,
      summary: async (args, { whose }) => ({ target: { id: whose?.id ?? args.person, name: whose?.name ?? args.person },
        items: ["Take down their page and event types", "Revoke their open booking links", "Keep their past bookings and reports"] }),
      async run(_args, { whose }) {
        if (!whose) throw new ToolRefusal("first_person", "The first person holds this Dial's own profile and cannot be removed.", {
          next: "Change who that is with dial.profile.save, or disable their event types with dial.event.disable.",
        });
        if (!await hostProfile.people.remove(whose.id)) throw new ToolRefusal("person_has_bookings", "This person still has bookings ahead.", {
          bookings: await hostProfile.people.obligations(whose.id),
          next: "Clear each of these first: give it to someone else with dial.bookings.reschedule and toEventTypeId, which tells the customer once, or cancel it with dial.bookings.cancel. A new time alone keeps the booking with this person. Requests waiting for approval need the host's answer in Dial. Then remove the person again.",
        });
        return { result: { id: whose.id, handle: whose.handle, removed: true, next: "Shared pages they were on go on with whoever is left. A visitor of this person's own address is shown everyone who can still be booked." } };
      },
    }),
  ];
}
