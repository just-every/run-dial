import { z } from "zod";
import { routingToken } from "../routing";
import { bookingPreferencesSchema } from "../locales";
import { clickIdsSchema } from "../analytics";
import { attributionSchema } from "../bookings";
import { hasSupportedInstantPrecision } from "../../shared/instants";
import { ianaTimeZoneSchema } from "../../shared/scheduling";

export const recurringEventSchema = z.object({
  handle: z.string().regex(/^[a-z0-9-]+$/).max(80),
  slug: z.string().regex(/^[a-z0-9-]+$/).max(80),
});

const weeklyStart = z.string().max(40).datetime({ offset: true }).refine(value => {
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) && instant.getUTCSeconds() === 0
    && instant.getUTCMilliseconds() === 0 && hasSupportedInstantPrecision(value);
});

/** A weekly proposal preserves the invitee's local hour across offset changes. */
export const recurringPreviewSchema = z.object({
  startAt: weeklyStart,
  inviteeTimezone: ianaTimeZoneSchema,
  count: z.coerce.number().int().min(2).max(24),
}).strict();

export type RecurringPreviewInput = z.infer<typeof recurringPreviewSchema>;

export const recurringConfirmationSchema = recurringPreviewSchema.extend({
  nonce: z.string().min(1).max(200),
  starts: z.array(weeklyStart).min(2).max(24),
  name: z.string().max(160),
  email: z.string().max(320),
  answers: z.record(z.string().max(100), z.union([z.string().max(4_000), z.array(z.string().max(500)).max(50)])),
  attribution: attributionSchema.optional(),
  clickIds: clickIdsSchema.optional(),
  preferences: bookingPreferencesSchema.optional(),
  routeToken: routingToken.optional(),
}).refine(value => value.starts.length === value.count, { path: ["starts"], message: "Choose a time for every week." });

export const seriesCancelSchema = z.object({
  position: z.number().int().min(1).max(24),
  scope: z.enum(["one", "following"]),
}).strict();

export type RecurringConfirmationInput = z.infer<typeof recurringConfirmationSchema>;
