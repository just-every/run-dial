import { z } from "zod";
import { hostDateSchema } from "../../shared/scheduling";

// Match the trimmed LINK-003 value stored on the booking. An empty filter must never widen a report.
const campaignLength = 500;
export const reportPeriodSchema = z.object({
  fromDate: hostDateSchema.optional(),
  throughDate: hostDateSchema.optional(),
  eventTypeId: z.string().length(26).optional(),
  utm_campaign: z.string().trim().min(1).max(campaignLength).optional(),
}).strict();
export type ReportPeriod = z.infer<typeof reportPeriodSchema>;

// A source row's bucket includes the field name as well as its full value.
export const reportBucketSchema = z.string().max("utm_campaign:".length + campaignLength).optional();
