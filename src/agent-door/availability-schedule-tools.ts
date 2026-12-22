import { requireNativeTargets } from "./scheduling-access";
import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { closureFields,scheduleInputSchema,type NamedSchedule,type ScheduleInput } from "../core/features/availability/schedule-input";
import { eventChangeClasses,eventIdInput } from "./event-tool-support";
import { arrayOutput,nativeTool,objectOutput,required,standard } from "./native-tool";
import { without } from "../core/shared/without";
import { personInput } from "./whose";

function requireNoClosures(input: ScheduleInput) {
  const fields = closureFields(input);
  if (fields.length) throw new ToolRefusal("invalid_request", "Holidays and time off belong to Your hours, which every event uses.", {
    fields, next: "Remove these fields from the named schedule and use dial.availability.save_closures for host-wide changes.",
  });
}

export function availabilityScheduleTools(services: AppServices): ToolDefinition[] {
  const read = { scope: "dial:read", readOnly: true, classes: ["standard"] as ["standard"], classify: () => standard(), clauses: ["AVAIL-011"] };
  const affected = async (schedule: NamedSchedule, input: ScheduleInput) => {
    const events = (await services.eventTypes.listEventTypes()).filter(event => event.person?.id === schedule.personId);
    const closuresChanged = schedule.isDefault && JSON.stringify([schedule.blockUsHolidays, schedule.reopenedHolidays, schedule.timeOff]) !== JSON.stringify([input.blockUsHolidays, input.reopenedHolidays, input.timeOff]);
    if (closuresChanged) return events;
    const hours = await services.yourHours.read(schedule.personId ?? null), uses = schedule.isDefault ? "yours" : schedule.id;
    const ids = new Set(hours.events.filter(event => event.uses === uses).map(event => event.id));
    return events.filter(event => ids.has(event.id));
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
      summary: (args, { named }) => ({ target: { name: args.name }, items: [`Create an unassigned named schedule${named ? ` for ${named.name}` : ""}`, `Schedule: ${JSON.stringify(without(args, "person"))}`] }),
      run: async (args, { whose }) => { requireNoClosures(args); return { result: await services.namedSchedules.save(args, undefined, whose?.id) }; },
    }),
    nativeTool({
      name: "dial.availability.save_schedule", title: "Save named schedule", description: "Replace native named hours and update every event using them. Only Your hours may contain holidays and time off, which apply across all events.",
      scope: "dial:write", readOnly: false, input: eventIdInput.extend({ schedule: scheduleInputSchema }).strict(), outputSchema: objectOutput,
      classes: ["standard", "live", "external"], clauses: ["AVAIL-001", "AVAIL-011"],
      async authorize(args, ctx) {
        const schedule = required(await services.namedSchedules.get(args.id));
        await requireNativeTargets(ctx.db, await affected(schedule, args.schedule));
      },
      classify: async args => eventChangeClasses(await affected(required(await services.namedSchedules.get(args.id)), args.schedule)),
      revisionType: "string", revision: async args => required(await services.namedSchedules.get(args.id)).updatedAt,
      summary: async args => {
        const schedule = required(await services.namedSchedules.get(args.id));
        const events = await affected(schedule, args.schedule);
        return { target: { id: schedule.id, name: schedule.name }, items: [`Affected events: ${events.map(event => `${event.title} (${event.id})`).join(", ") || "none"}`, `Schedule: ${JSON.stringify(args.schedule)}`] };
      },
      run: async args => {
        const schedule = required(await services.namedSchedules.get(args.id));
        if (!schedule.isDefault) requireNoClosures(args.schedule);
        return { result: await services.namedSchedules.save(args.schedule, schedule.id, schedule.personId) };
      },
    }),
    nativeTool({
      name: "dial.availability.save_closures", title: "Save host holidays and time off", description: "Replace holidays, reopened holiday dates and time off on native Your hours. These closures apply to every event of that person regardless of its hours choice, and to nobody else's.",
      scope: "dial:write", readOnly: false,
      input: scheduleInputSchema.pick({ blockUsHolidays: true, reopenedHolidays: true, timeOff: true }).extend({ person: personInput }).strict(), outputSchema: objectOutput,
      classes: ["standard", "live", "external"], clauses: ["AVAIL-001", "AVAIL-011"],
      classify: async (_args, { whose }) => eventChangeClasses((await services.eventTypes.listEventTypes()).filter(event => event.person?.id === whose?.id)),
      revisionType: "string", revision: async (_args, { whose }) => (await services.namedSchedules.yours(whose?.id))?.updatedAt ?? null,
      summary: async (args, { whose, named }) => {
        const schedule = await services.namedSchedules.yours(whose?.id);
        return { target: schedule ? { id: schedule.id, name: schedule.name } : { name: "Your hours" }, items: [`Apply holidays and time off to every event${named ? ` of ${named.name}` : ""}`, `Closures: ${JSON.stringify(without(args, "person"))}`] };
      },
      run: async (args, { whose }) => ({ result: await services.yourHours.saveClosures(without(args, "person"), whose?.id) }),
    }),
  ];
}
