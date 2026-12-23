import { z } from "zod";
import { refusal } from "./refusals";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { recurringAvailabilitySchema } from "../core/features/event-types/event-input";
import { dateAvailabilityOverrideInputSchema,hostDateSchema } from "../core/shared/scheduling";
import { hoursChangeClasses,visitsOutsideHours } from "./closing-time";
import { eventIdInput,eventRecord,eventWrite,recurringTargets } from "./event-tool-support";
import { dayWords,overrideWords,visitsStay,weekWords } from "./hours-words";
import { arrayOutput,nativeTool,required,standard } from "./native-tool";

export function eventHoursTools(services: AppServices): ToolDefinition[] {
  return [
    eventWrite(services, {
      name: "dial.event.replace_availability", title: "Replace recurring event hours", description: "Replace recurring native windows. When the event uses shared hours, update that schedule and every event using it. A change that only takes bookable times away is standard, so it takes effect at once unless company policy holds that class. One that opens any time on a published page is live and external. visitsInClosedTime names visits that now stand outside the hours: they are not moved or cancelled.",
      input: eventIdInput.extend({ windows: recurringAvailabilitySchema }).strict(), clauses: ["EVENT-002", "AVAIL-001", "AVAIL-011"],
      affected: args => recurringTargets(services, args.id),
      changeClasses: (args, events, ctx) => hoursChangeClasses(services, events, { week: { windows: args.windows, of: events.map(({ id }) => id) } }, ctx),
      items: async args => {
        const [schedule, targets] = await Promise.all([services.namedSchedules.forEvent(args.id), recurringTargets(services, args.id)]);
        return [schedule ? `Changes the shared hours "${schedule.name}", used by ${targets.map(event => event.title).join(", ")}` : "Changes this event's own hours", weekWords(args.windows), visitsStay];
      },
      run: async (args, ctx) => {
        const targets = await recurringTargets(services, args.id);
        const saved = required(await services.eventTypes.replaceRecurringAvailability(args.id, args.windows));
        return { result: { ...saved, ...await visitsOutsideHours(services, ctx, saved.person?.id, targets) } };
      },
    }),
    nativeTool({
      name: "dial.event.list_date_overrides", title: "List event date overrides", description: "List the event's native date-specific availability overrides.",
      scope: "dial:read", readOnly: true, input: eventIdInput, outputSchema: arrayOutput,
      classes: ["standard"], clauses: ["AVAIL-001"], classify: () => standard(),
      run: async args => ({ result: required(await services.eventTypes.listDateAvailabilityOverrides(args.id)) }),
    }),
    eventWrite(services, {
      name: "dial.event.save_date_override", title: "Save date availability override", description: "Replace one native host-date override, rejecting invalid windows, past dates and a missing or invalid host timezone. A change that only takes bookable times away is standard, so it takes effect at once unless company policy holds that class. One that opens any time on a published page is live and external. visitsInClosedTime names visits that now stand outside that date's hours: they are not moved or cancelled.",
      input: z.object({ id: eventIdInput.shape.id, override: dateAvailabilityOverrideInputSchema }).strict(), clauses: ["AVAIL-001", "AVAIL-005", "EVENT-002"],
      changeClasses: (args, events, ctx) => hoursChangeClasses(services, events, { date: args.override }, ctx),
      items: args => [`Changes the hours of one day, ${overrideWords(args.override)}`, visitsStay],
      run: async (args, ctx) => {
        const result = await services.eventTypes.replaceDateAvailabilityOverride(args.id, args.override);
        if (result.kind !== "saved") throw refusal(result.kind);
        const event = await eventRecord(services, args.id);
        return { result: { ...result.override, ...await visitsOutsideHours(services, ctx, event.person?.id, [event], undefined, args.override.hostDate) } };
      },
    }),
    eventWrite(services, {
      name: "dial.event.delete_date_override", title: "Delete date availability override", description: "Delete one native future host-date override so recurring hours apply again. Host-wide holidays and time off still apply.",
      input: eventIdInput.extend({ hostDate: hostDateSchema }).strict(), clauses: ["AVAIL-001", "AVAIL-005"], destructive: true,
      items: args => [`${dayWords(args.hostDate)} goes back to the weekly hours`],
      run: async args => {
        const result = await services.eventTypes.deleteDateAvailabilityOverride(args.id, args.hostDate);
        if (result !== "deleted") throw refusal(result);
        return { result: { id: args.id, hostDate: args.hostDate, deleted: true } };
      },
    }),
  ];
}
