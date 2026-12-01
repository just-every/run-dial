import { z } from "zod";
import { ianaTimeZoneSchema, scheduleWindowsSchema } from "../../shared/scheduling";

export const teamRecordId = z.string().regex(/^[0-9A-Z]{26}$/);
export const collectiveHostInput = z.object({
  name: z.string().trim().min(1).max(120),
  timezone: ianaTimeZoneSchema,
  windows: scheduleWindowsSchema.refine(windows => windows.length <= 28, "Use up to 28 weekly windows."),
}).strict();

export const collectiveEventInput = z.object({
  requiredHostIds: z.array(teamRecordId).min(1).max(10),
  optionalHostIds: z.array(teamRecordId).max(9),
  minimumOptional: z.number().int().min(0).max(9),
}).strict().superRefine((input, context) => {
  const ids = [...input.requiredHostIds, ...input.optionalHostIds];
  if (new Set(ids).size !== ids.length || ids.length > 10) {
    context.addIssue({ code: "custom", path: ["requiredHostIds"], message: "Choose up to ten different hosts." });
  }
  if (input.minimumOptional > input.optionalHostIds.length || input.requiredHostIds.length + input.minimumOptional < 2) {
    context.addIssue({ code: "custom", path: ["minimumOptional"], message: "The required hosts and optional minimum must together seat at least two hosts." });
  }
});

export type CollectiveHostInput = z.infer<typeof collectiveHostInput>;
export type CollectiveEventInput = z.infer<typeof collectiveEventInput>;
export type CollectiveHost = CollectiveHostInput & { id: string; revision: string };
export type CollectiveEvent = CollectiveEventInput & { eventTypeId: string; teamId: string; revision: string };
export type CollectiveAssignment = { revision: string; eventUpdatedAt: string; hosts: Array<{ id: string; revision: string }> };
