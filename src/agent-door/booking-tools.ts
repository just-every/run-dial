import { z } from "zod";
import { bookingActions, type AgentMail } from "./booking-actions";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { refusal } from "./refusals";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { bookingChanges } from "../core/features/bookings/changes";
import { nativeBooking } from "../core/features/bookings/delegation";
import { linkOpportunity, opportunityBookings } from "../core/features/bookings/opportunities";
import { hostDateFilterBounds } from "../core/features/bookings/operator-date-filters";
import { bookingApprovalTools } from "./booking-approvals";
import { bookingCalendarTools } from "./booking-calendar";
import { bookingReadClass,bookingResult,bookingTarget } from "./booking-native-state";
import { bookingChangeList,bookingId,bookingList,bookingOpportunity } from "./booking-schemas";
import { deliveryTools } from "./delivery-tools";
import { deskMoneyTools } from "./desk-money";
import { nativeTool,objectOutput,required,standard } from "./native-tool";
import { reportingTools } from "./reporting-tools";
import { requestTools } from "./request-tools";
import { resourceText } from "./resource-definition";
import { visitBillTool } from "./visit-bills";
import { personInput } from "./whose";

/** Native booking operations and the request, reporting and delivery doors they use. */
export function bookingTools(services: AppServices, mail?: AgentMail): ToolDefinition[] {
  return [
    nativeTool({
      name: "dial.bookings.list", title: "List bookings", scope: "dial:read", readOnly: true,
      description: "List bookings with submitted source and UTM attribution. To find a customer who wrote or called, pass their address or number as query. customer gives the start and the last time for a change where they are, and history the message behind each change. An address or number finds a booking; it does not prove who is writing. Supply installationId and opportunityId together for exact current machine links on the native host, across all dates by default. This returns compact booking references, writer receipts, current times and independent attendance. Verify the writer and upstream facts separately. Host dates use the host profile zone. Otherwise each booking carries its deliveries, so one call over the dates says for everyone whether the confirmation and each reminder is pending, succeeded, was not sent (suppressed, see suppressionReason) or failed, and who came. Older successes may include unmarked suppression. Use dial.delivery.list only for the retry time or next step of one booking's mail. Returns up to 500 safe records and totalCount; default 100. \"[link omitted]\" shortens this copy only.",
      input: bookingList.safeExtend({ person: personInput }), outputSchema: objectOutput, classes: ["sensitive"], clauses: ["BOOK-004", "REPORT-002"], untrusted: true,
      classify: args => bookingReadClass(args.limit),
      async run({ fromDate, throughDate, installationId, opportunityId, ...filters }, ctx) {
        const profile = await services.hostProfile.getProfile({ person: ctx.whose ?? undefined }), whose = ctx.named ? { person: ctx.named } : {};
        if ((fromDate || throughDate || installationId) && !profile) throw refusal("host_profile_required");
        const bounds = profile ? hostDateFilterBounds(fromDate, throughDate, profile.timezone) : {};
        if (installationId && opportunityId && profile) {
          const page = await opportunityBookings(ctx.db, { installationId, opportunityId, hostId: profile.id }, { ...filters, ...bounds });
          return { result: { ...whose, ...page, limit: filters.limit, offset: filters.offset, hostTimezone: profile.timezone } };
        }
        const result = await services.bookings.listForOperatorWithCount({ nativeHostOnly: true, ...filters, ...bounds, person: ctx.whose?.id ?? null });
        return { result: { ...whose, bookings: result.bookings.map(bookingResult), totalCount: result.totalCount, limit: filters.limit, offset: filters.offset, hostTimezone: profile?.timezone ?? null } };
      },
    }),
    nativeTool({
      name: "dial.bookings.read", title: "Read booking", scope: "dial:read", readOnly: true,
      description: "Read a booking with unverified source and UTM attribution, history, attendance, delivery roles and notice kinds, and money outcomes. Use dial.delivery.list for retry status. \"[link omitted]\" stands for a web address in this copy only: Dial keeps the full text and its mail shows the link.",
      input: bookingId, outputSchema: objectOutput, classes: ["sensitive"], clauses: ["BOOK-004", "BOOK-010", "BOOK-011", "PAY-003"], untrusted: true,
      classify: () => bookingReadClass(),
      async run({ id }) {
        return { result: bookingResult(required(await services.bookings.getForOperator(id))) };
      },
    }),
    nativeTool({
      name: "dial.bookings.outcomes", title: "Check current booking outcomes", scope: "dial:outcomes", readOnly: true,
      description: "Supply a booking id or both case-sensitive installationId and opportunityId. Returns only native-host state, current occurrence, current machine association and attendance status and time. Page pairs by offset and limit. Verify writer and evidence independently.",
      input: z.object({ hostId: z.never().optional(), teamId: z.never().optional(),
        id: bookingId.shape.id.optional(), installationId: bookingList.shape.installationId,
        opportunityId: bookingList.shape.opportunityId, limit: bookingList.shape.limit, offset: bookingList.shape.offset, person: personInput,
      }).strict().refine(args => args.id ? !args.installationId && !args.opportunityId && !args.offset : args.installationId && args.opportunityId),
      outputSchema: objectOutput, classes: ["sensitive"], clauses: ["BOOK-004", "BOOK-011", "REPORT-001"],
      classify: args => bookingReadClass(args.id ? 1 : args.limit), needsPerson: args => !args.id,
      async run({ id, installationId, opportunityId, limit, offset }, ctx) {
        const of = id ? await services.bookings.getForOperator(id) : { person: ctx.whose ?? undefined };
        const host = required(await services.hostProfile.getProfile(of));
        const lookup = id ? { id } : { installationId: required(installationId), opportunityId: required(opportunityId) };
        const result = await opportunityBookings(ctx.db, { ...lookup, hostId: host.id }, { limit, offset });
        if (id && !result.totalCount) throw new ToolRefusal("not_found", "The booking is unavailable to this host.", {
          next: "Check the booking ID with dial.bookings.list.",
        });
        return { result };
      },
    }),
    nativeTool({
      name: "dial.bookings.changes", title: "Read booking changes", scope: "dial:read", readOnly: true,
      description: "Read what happened since a saved position: each booking, move, cancellation and attendance mark on the native host, oldest first and once each. Start with after as an instant, then pass the returned cursor, and repeat while more is true. eventId and type match Dial's booking webhook, so they identify the same event to another system. Keep one cursor for each person. booking holds the current state, which can be newer than the change, and the unverified source in attribution. Bookings moved in from another scheduler appear only once changed; find them with dial.bookings.list. Changes appear after 30 seconds. Default 50, maximum 100.",
      input: bookingChangeList.extend({ person: personInput }), outputSchema: objectOutput, classes: ["sensitive"], clauses: ["BOOK-010", "AGENT-001"], untrusted: true,
      classify: args => bookingReadClass(args.limit),
      async run({ after, limit }, ctx) {
        const result = await bookingChanges(ctx.db, after, limit, ctx.now(), ctx.whose?.id ?? null);
        return { result: { ...(ctx.named ? { person: ctx.named } : {}), ...result, changes: result.changes.map(change => ({ ...change,
          reason: change.reason ? resourceText(change.reason) : null,
          booking: { ...change.booking, eventTitle: resourceText(change.booking.eventTitle),
            attribution: Object.fromEntries(Object.entries(change.booking.attribution).map(([key, value]) => [key, resourceText(value)])),
            invitee: { ...change.booking.invitee, name: resourceText(change.booking.invitee.name) } } })) } };
      },
    }),
    nativeTool({
      name: "dial.bookings.link_opportunity", title: "Link a booking to a deal", scope: "dial:link", readOnly: false,
      description: "Record which deal in another system a booking belongs to, after checking that deal there. installationId names that system or workspace and stays the same for all its deals. Use supersedes null for the first link, or the latest association id to correct it; opportunityId null withdraws it. The link follows the booking through moves. No message is sent and the other system is not contacted.",
      input: bookingOpportunity, outputSchema: objectOutput, classes: ["standard", "sensitive"], clauses: ["REPORT-001", "AGENT-001"],
      authorize: async (args, ctx) => { required(await nativeBooking(ctx.db, args.id)); },
      target: args => ({ kind: "booking", id: String(args.id) }),
      classify: () => [...standard(), ...bookingReadClass()],
      summary: async args => {
        const booking = required(await services.bookings.getForOperator(args.id));
        return { target: bookingTarget(booking, resourceText(booking.eventTitle)),
          items: [args.opportunityId ? `Link to ${args.installationId}/${args.opportunityId}` : "Withdraw the current link", args.supersedes ? `Replaces ${args.supersedes}` : "First link"] };
      },
      async run(args, ctx) {
        const receipt = await linkOpportunity(ctx.db, { bookingId: args.id, installationId: args.installationId, opportunityId: args.opportunityId,
          supersedes: args.supersedes, agentId: ctx.agent.id, operationId: ctx.operationId });
        if (!receipt) throw refusal("association_conflict");
        return { result: { bookingId: args.id, installationId: args.installationId, opportunityId: args.opportunityId, ...receipt } };
      },
    }),
    visitBillTool(services), ...bookingActions(services, mail), ...deskMoneyTools(services),
    ...bookingApprovalTools(services), ...bookingCalendarTools(services),
    ...requestTools(services), ...reportingTools(services), ...deliveryTools(services),
  ];
}
