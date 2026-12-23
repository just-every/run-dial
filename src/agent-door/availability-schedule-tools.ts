import { requireNativeTargets } from "./scheduling-access";
import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import type { Closures } from "../core/features/availability";
import { closedOn } from "../core/features/availability/only-closes";
import { closureFields,scheduleInputSchema,type NamedSchedule,type ScheduleInput } from "../core/features/availability/schedule-input";
import { hoursChangeClasses,visitsOutsideHours,visitsStanding } from "./closing-time";
import { eventIdInput } from "./event-tool-support";
import { closureWords,visitsStay,weekWords } from "./hours-words";
import { arrayOutput,nativeTool,objectOutput,required,standard } from "./native-tool";
import { refusal } from "./refusals";
import { without } from "../core/shared/without";
import { personInput } from "./whose";

function requireNoClosures(input: ScheduleInput) {
  const fields = closureFields(input);
  if (fields.length) throw new ToolRefusal("invalid_request", "Holidays and time off belong to Your hours, which every event uses.", {
    fields, next: "Remove these fields from the named schedule and use dial.availability.save_closures for host-wide changes.",
  });
}

const noClosures: Closures = { blockUsHolidays: false, reopenedHolidays: [], timeOff: [] };

export function availabilityScheduleTools(services: AppServices): ToolDefinition[] {
  const read = { scope: "dial:read", readOnly: true, classes: ["standard"] as ["standard"], classify: () => standard(), clauses: ["AVAIL-011"] };
  /** Every event that the change reaches, and which of them take their weekly hours from this schedule. */
  const affected = async (schedule: NamedSchedule, input: ScheduleInput) => {
    const events = (await services.eventTypes.listEventTypes()).filter(event => event.person?.id === schedule.personId);
    const closuresChanged = schedule.isDefault && JSON.stringify([schedule.blockUsHolidays, schedule.reopenedHolidays, schedule.timeOff]) !== JSON.stringify([input.blockUsHolidays, input.reopenedHolidays, input.timeOff]);
    const hours = await services.yourHours.read(schedule.personId ?? null), uses = schedule.isDefault ? "yours" : schedule.id;
    const using = hours.events.filter(event => event.uses === uses).map(event => event.id);
    return { events: closuresChanged ? events : events.filter(event => using.includes(event.id)), using };
  };
  return [
    nativeTool({
      ...read, name: "dial.availability.list_schedules", title: "List named schedules", description: "List a person's native reusable schedules and their event counts, including Your hours.",
      input: z.object({ person: personInput }).strict(), outputSchema: arrayOutput, run: async (_args, { whose }) => ({ result: await services.namedSchedules.list(whose?.id ?? null) }),
    }),
    nativeTool({
      ...read, name: "dial.availability.get_schedule", title: "Read named schedule", description: "Read one existing native named schedule and its persisted revision.",
      input: eventIdInput, outputSchema: objectOutput, run: async args => ({ result: required(await services.namedSchedules.get(args.id)) }),
    }),
    nativeTool({
      name: "dial.availability.create_schedule", title: "Create named schedule", description: "Create native reusable weekly hours. No event uses them until dial.availability.choose_event_hours assigns them. Holidays and time off must stay on Your hours.",
      scope: "dial:write", readOnly: false, input: scheduleInputSchema.extend({ person: personInput }), outputSchema: objectOutput,
      classes: ["standard"], clauses: ["AVAIL-011"], classify: () => standard(),
      summary: (args, { named }) => ({ target: { name: args.name }, items: [`Create an unassigned named schedule${named ? ` for ${named.name}` : ""}`, weekWords(args.windows)] }),
      run: async (args, { whose }) => { requireNoClosures(args); return { result: await services.namedSchedules.save(args, undefined, whose?.id) }; },
    }),
    nativeTool({
      name: "dial.availability.save_schedule", title: "Save named schedule", description: "Replace native named hours and update every event using them. Only Your hours may contain holidays and time off, which apply across all events. A change that only takes bookable times away is standard, so it takes effect at once unless company policy holds that class. One that opens any time on a published page is live and external. visitsInClosedTime names visits that now stand outside the hours: they are not moved or cancelled.",
      scope: "dial:write", readOnly: false, input: eventIdInput.extend({ schedule: scheduleInputSchema }).strict(), outputSchema: objectOutput,
      classes: ["standard", "live", "external"], clauses: ["AVAIL-001", "AVAIL-011"],
      async authorize(args, ctx) {
        const schedule = required(await services.namedSchedules.get(args.id));
        await requireNativeTargets(ctx.db, (await affected(schedule, args.schedule)).events);
      },
      classify: async (args, ctx) => {
        const schedule = required(await services.namedSchedules.get(args.id)), { events, using } = await affected(schedule, args.schedule);
        return hoursChangeClasses(services, events, { week: { windows: args.schedule.windows, of: using }, ...(schedule.isDefault ? { closures: { before: schedule, after: args.schedule } } : {}) }, ctx);
      },
      revisionType: "string", revision: async args => required(await services.namedSchedules.get(args.id)).updatedAt,
      summary: async args => {
        const schedule = required(await services.namedSchedules.get(args.id)), { events } = await affected(schedule, args.schedule);
        return { target: { id: schedule.id, name: schedule.name }, items: [...(args.schedule.name === schedule.name ? [] : [`Rename to ${args.schedule.name}`]),
          `Changes the hours of ${events.map(event => event.title).join(", ") || "no event yet"}`, weekWords(args.schedule.windows), ...(schedule.isDefault ? closureWords(args.schedule, schedule) : []), visitsStay] };
      },
      judges: async args => required(await services.namedSchedules.get(args.id)).updatedAt,
      run: async (args, ctx) => {
        const schedule = required(await services.namedSchedules.get(args.id));
        if (!schedule.isDefault) requireNoClosures(args.schedule);
        const { events, using } = await affected(schedule, args.schedule);
        const saved = await services.namedSchedules.replace(schedule.id, args.schedule, ctx.judgedOn);
        if (!saved) throw refusal("hours_changed");
        return { result: { ...saved, ...await visitsOutsideHours(services, ctx, schedule.personId, events.filter(event => using.includes(event.id)), schedule.isDefault ? args.schedule : undefined) } };
      },
    }),
    nativeTool({
      name: "dial.availability.save_closures", title: "Save host holidays and time off", description: "Replace holidays, reopened holiday dates and time off on native Your hours. These closures apply to every event of that person regardless of its hours choice, and to nobody else's. Send the whole list: read dial.availability.get_hours first, keep the days off that still hold and add the new ones. When somebody is ill, add today. A change that only takes bookable times away is standard, so it takes effect at once unless company policy holds that class. One that opens any time on a published page is live and external, so send it as a call of its own. visitsInClosedTime names the visits that already stand on the closed days: they are not moved or cancelled.",
      scope: "dial:write", readOnly: false,
      input: scheduleInputSchema.pick({ blockUsHolidays: true, reopenedHolidays: true, timeOff: true }).extend({ person: personInput }).strict(), outputSchema: objectOutput,
      classes: ["standard", "live", "external"], clauses: ["AVAIL-001", "AVAIL-011"],
      classify: async (args, ctx) => hoursChangeClasses(services, (await services.eventTypes.listEventTypes()).filter(event => event.person?.id === ctx.whose?.id),
        { closures: { before: await services.namedSchedules.yours(ctx.whose?.id) ?? noClosures, after: args } }, ctx),
      revisionType: "string", revision: async (_args, { whose }) => (await services.namedSchedules.yours(whose?.id))?.updatedAt ?? null,
      summary: async (args, { whose, named }) => {
        const schedule = await services.namedSchedules.yours(whose?.id);
        return { target: schedule ? { id: schedule.id, name: schedule.name } : { name: "Your hours" }, items: [`Set the days off on every event${named ? ` of ${named.name}` : ""}`, ...closureWords(args, schedule ?? noClosures), visitsStay] };
      },
      judges: async (_args, { whose }) => (await services.namedSchedules.yours(whose?.id))?.updatedAt ?? null,
      run: async (args, ctx) => {
        const saved = await services.yourHours.saveClosures(without(args, "person"), ctx.whose?.id, ctx.judgedOn);
        if (!saved) throw refusal("hours_changed");
        const standing = await visitsStanding(services, ctx, ctx.whose?.id,(_visit, hostDate) => closedOn(args, hostDate));
        if (saved.windows.length) return { result: { ...saved, ...standing } };
        const noHours = "No weekly hours are saved for this person, so an event that uses Your hours offers no time. Ask when they work and save it with dial.availability.save_schedule and this id, keeping the days off.";
        return { result: { ...saved, ...standing, next: standing.next ? `${standing.next} ${noHours}` : noHours } };
      },
    }),
  ];
}
