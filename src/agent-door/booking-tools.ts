import { z } from "zod";
import { bookingActions } from "./booking-actions";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { refusal } from "./refusals";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { opportunityBookings } from "../core/features/bookings/opportunities";
import { hostDateFilterBounds } from "../core/features/bookings/operator-date-filters";
import { bookingApprovalTools } from "./booking-approvals";
import { bookingCalendarTools } from "./booking-calendar";
import { bookingReadClass,bookingResult } from "./booking-native-state";
import { bookingId,bookingList } from "./booking-schemas";
import { deliveryTools } from "./delivery-tools";
import { nativeTool,objectOutput,required } from "./native-tool";
import { reportingTools } from "./reporting-tools";
import { requestTools } from "./request-tools";

/** Native booking operations and the request, reporting and delivery doors they use. */
export function bookingTools(services: AppServices): ToolDefinition[] {
  return [
    nativeTool({
      name: "dial.bookings.list", title: "List bookings", scope: "dial:read", readOnly: true,
      description: "List bookings with submitted source and UTM attribution. Supply installationId and opportunityId together for exact current machine links on the native host, across all dates by default. This returns compact booking references, writer receipts, current times and independent attendance. Verify the writer and upstream facts separately. Host dates use the host profile zone. Returns up to 500 safe records and totalCount; default 100.",
      input: bookingList, outputSchema: objectOutput, classes: ["sensitive"], clauses: ["BOOK-004", "REPORT-002"], untrusted: true,
      classify: args => bookingReadClass(args.limit),
      async run({ fromDate, throughDate, installationId, opportunityId, ...filters }, ctx) {
        const profile = await services.hostProfile.getProfile();
        if ((fromDate || throughDate || installationId) && !profile) throw refusal("host_profile_required");
        const bounds = profile ? hostDateFilterBounds(fromDate, throughDate, profile.timezone) : {};
        if (installationId && opportunityId && profile) {
          const page = await opportunityBookings(ctx.db, { installationId, opportunityId, hostId: profile.id }, { ...filters, ...bounds });
          return { result: { ...page, limit: filters.limit, offset: filters.offset, hostTimezone: profile.timezone } };
        }
        const result = await services.bookings.listForOperatorWithCount({ nativeHostOnly: true, ...filters, ...bounds });
        return { result: { bookings: result.bookings.map(bookingResult), totalCount: result.totalCount, limit: filters.limit, offset: filters.offset, hostTimezone: profile?.timezone ?? null } };
      },
    }),
    nativeTool({
      name: "dial.bookings.read", title: "Read booking", scope: "dial:read", readOnly: true,
      description: "Read a booking with unverified source and UTM attribution, history, attendance, delivery roles and notice kinds, and money outcomes. Use dial.delivery.list for retry status.",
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
        opportunityId: bookingList.shape.opportunityId, limit: bookingList.shape.limit, offset: bookingList.shape.offset,
      }).strict().refine(args => args.id ? !args.installationId && !args.opportunityId && !args.offset : args.installationId && args.opportunityId),
      outputSchema: objectOutput, classes: ["sensitive"], clauses: ["BOOK-004", "BOOK-011", "REPORT-001"],
      classify: args => bookingReadClass(args.id ? 1 : args.limit),
      async run({ id, installationId, opportunityId, limit, offset }, ctx) {
        const host = required(await services.hostProfile.getProfile());
        const lookup = id ? { id } : { installationId: required(installationId), opportunityId: required(opportunityId) };
        const result = await opportunityBookings(ctx.db, { ...lookup, hostId: host.id }, { limit, offset });
        if (id && !result.totalCount) throw new ToolRefusal("not_found", "The booking is unavailable to this host.", {
          next: "Check the booking ID with dial.bookings.list.",
        });
        return { result };
      },
    }),
    ...bookingActions(services),
    ...bookingApprovalTools(services), ...bookingCalendarTools(services),
    ...requestTools(services), ...reportingTools(services), ...deliveryTools(services),
  ];
}
