import { z } from "zod";
import { opportunityReference } from "../core/features/api-credentials";
import { hostDateSchema, ianaTimeZoneSchema } from "../core/shared/scheduling";
import { hasSupportedInstantPrecision } from "../core/shared/instants";
import { clientKey } from "../core/shared/no-address";
import { changeReason, personName } from "../core/shared/one-line";

export const bookingId = z.object({ id: z.string().length(26) }).strict();
export const bookingInstant = z.string().datetime({ offset: true })
  .refine(hasSupportedInstantPrecision, "Use an instant with at most millisecond precision.")
  .refine(value => Number.isFinite(Date.parse(value)), "Use a valid instant.")
  .transform(value => new Date(value).toISOString());

/** The native operator list rules, without the HTTP string encoding of booleans. */
export const bookingList = z.object({
  hostId: z.never().optional(), teamId: z.never().optional(),
  installationId: z.string().regex(opportunityReference).optional(),
  opportunityId: z.string().regex(opportunityReference).optional(),
  attendance: z.enum(["attended", "no_show", "unmarked"]).optional(),
  rescheduleRequest: z.enum(["open", "picked", "expired", "cancelled"]).optional(),
  state: z.enum(["confirmed", "cancelled", "rescheduled"]).optional(),
  time: z.enum(["future", "past"]).optional(),
  eventTypeId: z.string().length(26).optional(),
  from: bookingInstant.optional(), fromDate: hostDateSchema.optional(),
  throughDate: hostDateSchema.optional(), to: bookingInstant.optional(),
  order: z.literal("created").optional(),
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
  deliveryFailed: z.boolean().optional(),
  query: z.string().trim().min(1).max(160).optional().describe("Find one customer's bookings by part of the name, by email address or by phone number as they write it, or find what a message led to by its reference."),
}).strict().superRefine((input, context) => {
  if (Boolean(input.installationId) !== Boolean(input.opportunityId))
    context.addIssue({ code: "custom", message: "Supply installationId and opportunityId together." });
  if (input.fromDate && input.throughDate && input.fromDate > input.throughDate)
    context.addIssue({ code: "custom", path: ["throughDate"], message: "The end must follow the start." });
  if ((input.fromDate || input.throughDate) && (input.from || input.to))
    context.addIssue({ code: "custom", path: ["fromDate"], message: "Choose host dates or instant boundaries." });
  if (input.from && input.to && input.from > input.to)
    context.addIssue({ code: "custom", path: ["to"], message: "The end must follow the start." });
});

export const bookingChangeList = z.object({
  after: z.union([z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/), bookingInstant]).optional(),
  limit: z.number().int().min(1).max(100).default(50),
}).strict();
export const bookingOpportunity = bookingId.extend({
  installationId: z.string().regex(opportunityReference), opportunityId: z.string().regex(opportunityReference).nullable(),
  supersedes: z.string().length(26).nullable(),
});

export const bookingCreate = z.object({
  idempotencyKey: z.string().uuid().optional(), requestId: z.string().length(26).optional(),
  eventTypeId: z.string().length(26), locationId: z.string().max(80).optional(),
  locationInput: z.string().max(1000).optional(), durationMinutes: z.number().int().min(5).max(480).optional(),
  startAt: bookingInstant, inviteeTimezone: ianaTimeZoneSchema,
  name: personName(),
  email: clientKey.optional().describe("The client's email address. Leave it out for a client who has none, and never make one up: Dial then writes nothing to them, and you or the desk must tell them. To book such a client again, give the client reference Dial returned (no-email:…)."),
  phone: z.string().trim().min(1).max(40).optional().describe("The client's telephone number, which dial.bookings.list finds them by. Give it whenever they have no email address, because it is the only way to reach them and to tell two people with one name apart."),
  newClient: z.boolean().optional().describe("Only without an email address, after client_unclear named others with this name: true says that this is a different person."),
  // Base's schema dialect supports additionalProperties, but not propertyNames.
  answers: z.object({}).catchall(z.union([z.string().max(4_000), z.array(z.string().max(500)).max(50)]))
    .refine(values => Object.keys(values).every(key => key.length <= 100)),
  overrideNoticeAndHorizon: z.boolean().default(false),
}).strict();

export const cancellation = bookingId.extend({
  reason: changeReason(),
  refund: z.object({ amountCents: z.number().int().min(0).max(99_999_999), reason: z.string().trim().min(1).max(500) }).strict().optional(),
});
export const reschedule = bookingId.extend({
  durationMinutes: z.number().int().min(5).max(480).optional(), startAt: bookingInstant,
  inviteeTimezone: ianaTimeZoneSchema, reason: changeReason(),
  overridePublishedAvailability: z.boolean().default(false),
});
export const newTimeRequest = bookingId.extend({
  message: z.string().trim().max(1000).default(""), releaseTime: z.boolean(),
  expiresInDays: z.number().int().min(1).max(30).default(14),
  reminderHours: z.number().int().min(1).max(168).nullable().default(null),
});
