import { z } from "zod";
import { hostDateSchema, scheduleWindowsSchema } from "../../shared/scheduling";

export const scheduleInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  windows: scheduleWindowsSchema,
  blockUsHolidays: z.boolean(),
  reopenedHolidays: z.array(hostDateSchema).max(1000),
  timeOff: z.array(z.object({ startDate: hostDateSchema, endDate: hostDateSchema }).refine(range => range.endDate >= range.startDate, "Time off must end on or after its first date.")).max(100),
}).strict();
export type ScheduleInput = z.infer<typeof scheduleInputSchema>;
export type NamedSchedule = ScheduleInput & { id: string; isDefault: boolean; createdAt: string; updatedAt: string; eventCount: number };

/** Holidays and time off live with your hours and apply to every event; any other schedule keeps them off. */
export function closureFields(input: Pick<ScheduleInput, "blockUsHolidays" | "reopenedHolidays" | "timeOff">) {
  return [...input.blockUsHolidays ? ["blockUsHolidays"] : [], ...input.reopenedHolidays.length ? ["reopenedHolidays"] : [], ...input.timeOff.length ? ["timeOff"] : []];
}
