import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { refusal } from "./refusals";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { stateDigest } from "./booking-native-state";
import { upcomingFor } from "../core/features/bookings/changes";
import { nativeTool,objectOutput,required,standard } from "./native-tool";
import { resourceText } from "./resource-definition";
import { stopAddress } from "../core/features/public-abuse/company-stops";
import { addressOf, clientKey, hearsNothing, noAddress } from "../core/shared/no-address";

const email = clientKey.describe("The client's email address, or the client reference (no-email:…) Dial gives for one without an address.");
/** An agent reads an address or none. The reference stands beside it, so that nobody takes it for one. */
const named = <T extends { email: string }>({ email, ...client }: T) => ({ email: addressOf(email), ...(noAddress(email) ? { client: email } : {}), ...client });
const page = z.object({ limit: z.number().int().min(1).max(100).default(100), offset: z.number().int().min(0).default(0) }).strict();
const sensitive = (measure: number) => [{ class: "sensitive" as const, facts: { measure, kind: "client scheduling records" } }];

export function clientTools(services: AppServices): ToolDefinition[] {
  const records = services.clients.records;
  const uri = async (address: string) => {
    const profile = await records.profile(address);
    if (!profile) throw refusal("client_not_found");
    return `dial://clients/${profile.id}`;
  };
  const known = async (address: string) => {
    if (!(await services.clients.history(address, 1, 0, true)).totalCount) throw refusal("client_not_found");
    return records.details(address);
  };
  /** A decided approval keeps `id` and loses the address. Person erasure finds what the summary still says by it. */
  const person = async (address: string) => {
    const { email } = await known(address), id = (await services.bookingLinks.bindRecipient({ name: "", email })).address;
    return noAddress(email) ? { id, name: (await services.clients.history(address, 1, 0, true)).name } : { id, email };
  };
  const merged = async (address: string) => {
    const { email } = await known(address);
    return noAddress(email) ? `${(await services.clients.history(address, 1, 0, true)).name}, who has no email address,` : email;
  };
  const revision = async (address: string) => (await records.profile(address))?.revision ?? 0;
  return [
    nativeTool({
      name: "dial.clients.list", title: "List clients", description: "Read primary-invitee client identities and booking counts, including merged aliases. A client without an email address has email null, a client reference to name them by, and their last telephone number. remindersOffAt says that they asked for no reminders. Paginated up to 100 clients.",
      scope: "dial:read", readOnly: true, input: page, outputSchema: objectOutput, classes: ["sensitive"], clauses: ["CLIENT-001"],
      classify: async args => sensitive((await services.clients.list(args.limit, args.offset, true)).clients.length),
      async run(args) {
        const { clients, totalCount } = await services.clients.list(args.limit, args.offset, true);
        return { result: { clients: clients.map(named), totalCount } };
      },
    }),
    nativeTool({
      name: "dial.clients.history", title: "Read client history", description: "Read native client notes, text fields, aliases and paginated bookings with answers, attendance, payment state and annotations. No booking manage capabilities.",
      scope: "dial:read", readOnly: true, input: page.extend({ email }).strict(), outputSchema: objectOutput, classes: ["sensitive"], clauses: ["CLIENT-001", "CUSTOM-002"], untrusted: true,
      classify: async args => sensitive((await services.clients.history(args.email, args.limit, args.offset, true)).ids.length + 1),
      async run(args) {
        const history = await services.clients.history(args.email, args.limit, args.offset, true);
        if (!history.totalCount) throw refusal("client_not_found");
        const bookings = [];
        for (const id of history.ids) {
          const booking = await services.bookings.getForOperator(id);
          if (!booking) continue; // Concurrent erasure must not return an old projection.
          bookings.push({ id: booking.id, ...(booking.person ? { person: booking.person } : {}), name: booking.inviteeName, email: addressOf(booking.inviteeEmail),
            eventTitle: booking.eventTitle, eventTypeId: booking.eventTypeId, state: booking.state,
            startAt: booking.occurrence.startAt, endAt: booking.occurrence.endAt,
            hostTimezone: booking.hostTimezone, inviteeTimezone: booking.inviteeTimezone,
            answers: booking.answers, attendance: booking.attendance, payment: booking.payment ?? null,
            customFields: await services.customFields.entries("booking", id) });
        }
        const details = await records.details(args.email);
        return { result: { ...named(details), aliases: details.aliases.filter(alias => !noAddress(alias)),
          ...(noAddress(details.email) ? { phone: history.phone ?? null, hearsNothing } : {}), totalCount: history.totalCount, bookings } };
      },
    }),
    nativeTool({
      name: "dial.clients.add_note", title: "Add client note", description: "Add a private scheduling note to an existing client as the current native owner.",
      scope: "dial:write", readOnly: false, input: z.object({ email, body: z.string().trim().min(1).max(5000) }).strict(), outputSchema: objectOutput, classes: ["standard"], clauses: ["CLIENT-001"],
      classify: () => standard(), revisionType: "integer", revision: args => revision(args.email),
      summary: async args => ({ target: await person(args.email), items: ["Add a private client note", args.body] }),
      async run(args, ctx) {
        const id = await records.add(args.email, { body: `${ctx.actor.label}\n\n${args.body}`, operatorId: ctx.person.id });
        if (!id) throw refusal("client_not_found");
        ctx.emit("dial.client.note_added", await uri(args.email), { id, actorLabel: ctx.actor.label });
        return { result: { id } };
      },
    }),
    nativeTool({
      name: "dial.clients.add_field", title: "Add client text field", description: "Add a native private client text annotation, up to 20 per client. These are not shared typed field definitions.",
      scope: "dial:write", readOnly: false, input: z.object({ email, label: z.string().trim().min(1).max(120), value: z.string().trim().min(1).max(5000) }).strict(), outputSchema: objectOutput, classes: ["standard"], clauses: ["CLIENT-001"],
      classify: () => standard(), revisionType: "integer", revision: args => revision(args.email),
      summary: async args => ({ target: await person(args.email), items: [args.label, args.value] }),
      async run(args, ctx) {
        const id = await records.add(args.email, { label: args.label, value: args.value });
        if (!id) throw new ToolRefusal("client_field_refused", "Dial could not add the client text field.", {
          next: "Check dial.clients.history for the client and the limit of 20 text fields.",
        });
        ctx.emit("dial.client.field_added", await uri(args.email), { id, actorLabel: ctx.actor.label });
        return { result: { id } };
      },
    }),
    nativeTool({
      name: "dial.clients.reminders", title: "Turn one client's reminders off or on", scope: "dial:write", readOnly: false,
      description: "Record that one client wants no reminders of their visits, or wants them again. This is not a stop: Dial still emails them every confirmation, change and cancellation. When they want no more letters use dial.stops.take, and when they want no contact at all use dial.clients.stop. It covers every visit they have and every one booked later, and the hosts keep their own reminders. A client who has already been here or is booked; Dial has no record of anybody else.",
      input: z.object({ email, wanted: z.boolean().describe("false: no reminders for this client. true: reminders again, for visits whose reminder time is still to come.") }).strict(),
      outputSchema: objectOutput, classes: ["standard"], clauses: ["CLIENT-001", "AGENT-001"], classify: () => standard(), revisionType: "integer", revision: args => revision(args.email),
      summary: async args => ({ target: await person(args.email), items: args.wanted
        ? ["Send this client reminders again"] : ["Send this client no reminders", "Confirmations, changes and cancellations still go"] }),
      async run(args, ctx) {
        await known(args.email);
        const details = await records.setReminders(args.email, args.wanted);
        if (!details) throw refusal("client_not_found");
        ctx.emit("dial.client.reminders_set", await uri(args.email), { wanted: args.wanted, actorLabel: ctx.actor.label });
        return { result: { wanted: args.wanted, remindersOffAt: details.remindersOffAt, ...(noAddress(details.email) ? { hearsNothing } : {
          stillGoes: "Confirmations, changes and cancellations still go to this client." }) } };
      },
    }),
    nativeTool({
      name: "dial.clients.set_email", title: "Give a client their email address", scope: "dial:write", readOnly: false,
      description: "Write down the email address of a client who had none, once they gave it. They keep their visits, notes and fields, and the old reference still finds them. Nothing is sent now. From here on Dial writes to them about changes to the visits they already have and about new ones, but it queues no reminder for a visit booked before. Never make an address up. If another client already has the address Dial refuses, because two people in one household may share one: join them with dial.clients.merge only when they are the same person.",
      input: z.object({ client: clientKey.describe("The client reference (no-email:…)."), email: z.string().trim().email().max(320) }).strict(),
      outputSchema: objectOutput, classes: ["standard"], clauses: ["CLIENT-001", "AGENT-001"], classify: () => standard(), revisionType: "integer", revision: args => revision(args.client),
      summary: async args => ({ target: await person(args.client), items: [`Write down ${args.email} as this client's email address`, "Nothing is sent now. Dial writes to them about later changes and new visits"] }),
      async run(args, ctx) {
        await known(args.client);
        const outcome = await records.giveAddress(args.client, args.email, ctx.person.id, { id: ctx.agent.id, label: ctx.actor.label, approvers: ctx.approvers });
        if (outcome !== "given") throw refusal(outcome === "missing" ? "client_not_found" : outcome === "has_address" ? "client_has_address" : outcome);
        ctx.emit("dial.client.address_given", await uri(args.client), { actorLabel: ctx.actor.label });
        const upcoming = await upcomingFor(ctx.db, await records.addresses(args.client), new Date(ctx.now()).toISOString());
        return { result: { email: (await records.details(args.client)).email, sent: false,
          upcoming: upcoming.map(row => ({ ...row, eventTitle: resourceText(row.eventTitle) })),
          next: upcoming.length ? "Dial sent nothing about these visits and will not remind the client of them, so tell them the times. A change to one of them is emailed." : "Dial emails this client from their next visit on." } };
      },
    }),
    nativeTool({
      name: "dial.clients.stop", title: "Stop writing to a person", scope: "dial:stop", readOnly: false,
      description: "Record that a person wants no contact at all, here or in another system. When they only want no more letters, use dial.stops.take. Works for an address Dial has never seen and covers merged aliases. Dial then refuses new offers, bookings and requests for them and every email to them, including mail already queued and reminders. The one exception is the answer to something they do themselves afterwards, such as moving or cancelling with their own link or paying a balance. Returns covers and notCovered in words, and their upcoming bookings; nothing is cancelled and no notice of a change that you or the host make will reach them. Repeating it is safe and keeps the first date. Only an owner or admin can lift it, in Settings under Blocked addresses.",
      input: z.object({ email }).strict(), outputSchema: objectOutput, classes: ["standard", "sensitive"], clauses: ["PUBLIC-006", "AGENT-001"], untrusted: true,
      classify: () => [...standard(), ...sensitive(1)],
      summary: async args => ({ target: noAddress(args.email) ? await person(args.email) : { email: args.email }, items: ["Stop all Dial email to this person, except answers to what they do themselves afterwards","Refuse new offers and bookings for them", "Existing bookings stay as they are"] }),
      async run(args, ctx) {
        const aliases = (await records.details(args.email)).aliases.filter(alias => !noAddress(alias));
        if (!aliases.length) throw refusal("no_address");
        const teammate = await ctx.db.prepare("SELECT 1 FROM operators WHERE removed_at IS NULL AND normalized_email IN (SELECT value FROM json_each(?))")
          .bind(JSON.stringify(aliases)).first();
        if (teammate) throw refusal("teammate_address");
        const stopped = [];
        for (const address of aliases) {
          const rule = required(await services.publicAbuse.add("email", address, ctx.person.id));
          stopped.push({ email: rule.value, since: rule.createdAt });
        }
        await services.letterStops.record(stopped.flatMap(({ email, since }) => {
          const address = stopAddress(email);
          return address ? [{ email: address, at: since, said_to: "Dial, recorded by an agent" }] : [];
        }));
        const upcoming = await upcomingFor(ctx.db, aliases, new Date(ctx.now()).toISOString());
        return { result: { stopped,
          covers: "Every email from Dial to these addresses from now on: mail already queued, reminders, and notices of changes that the host or an agent makes. New offers, bookings and requests are refused.",
          notCovered: "Dial still answers what this person does themselves from now on, such as moving or cancelling with their own link, asking for a new link, or paying a balance or invoice. Invitations from the calendar provider and mail from other systems are not Dial's: stop those where they are sent.",
          upcoming: upcoming.map(row => ({ ...row, eventTitle: resourceText(row.eventTitle) })) } };
      },
    }),
    nativeTool({
      name: "dial.clients.merge", title: "Merge clients", description: "Merge two existing client records, retaining booking rows, aliases, notes and text fields and removing the source profile. If either client has a blocked email address, all their addresses are then blocked and Dial stops writing to them. When only one of the two has an email address, the joined client keeps it. If either asked for no reminders, that holds for both. The native audit names the agent as preparer, its sponsoring owner and any real approvers.",
      scope: "dial:write", readOnly: false, input: z.object({ source: email, target: email }).strict(), outputSchema: objectOutput, classes: ["standard", "destructive"], clauses: ["CLIENT-001"],
      classify: () => [...standard(), { class: "destructive", facts: { measure: 1 } }], revisionType: "string",
      revision: async args => stateDigest(await Promise.all([records.profile(args.source), records.profile(args.target)])),
      summary: async args => ({ target: await person(args.target), items: [`Merge ${await merged(args.source)} into this client; keep its aliases and scheduling history`] }),
      async run(args, ctx) {
        const outcome = await records.merge(args.source, args.target, ctx.person.id, {
          id: ctx.agent.id, label: ctx.actor.label, approvers: ctx.approvers,
        });
        if (outcome !== "merged") throw refusal(outcome === "missing" ? "client_not_found" : "client_identical");
        ctx.emit("dial.client.merged", await uri(args.target), { actorLabel: ctx.actor.label });
        return { result: { merged: true } };
      },
    }),
  ];
}
