import { z } from "zod";

export const maxFollowUpDelayMinutes = 30 * 24 * 60;
export const followUpSettings = z.object({
  enabled: z.boolean(),
  delayMinutes: z.number().int().min(0).max(maxFollowUpDelayMinutes),
  requiresAttendance: z.boolean(),
  subject: z.string().trim().min(1).max(200).refine(value => !/[\r\n]/.test(value), "Use one subject line."),
  text: z.string().trim().min(1).max(8000),
}).strict();

export type FollowUpSettings = z.infer<typeof followUpSettings>;
