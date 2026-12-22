import { z } from "zod";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { bookingReadClass } from "./booking-native-state";
import { nativeTool,objectOutput } from "./native-tool";
import { resourceText } from "./resource-definition";
import { personInput } from "./whose";

export function bookingApprovalTools(services: AppServices): ToolDefinition[] {
  return [
    nativeTool({
      name: "dial.bookings.approvals_list", title: "List pending booking approvals", scope: "dial:read", readOnly: true,
      description: "Page pending approval requests on the native host with offset and limit (up to 100), including public payment state and frozen amounts without authorization secrets.",
      input: z.object({ limit: z.number().int().min(1).max(100).default(100), offset: z.number().int().min(0).default(0), person: personInput }).strict(), outputSchema: objectOutput, classes: ["sensitive"], clauses: ["BOOK-002", "PAY-007"], untrusted: true,
      classify: args => bookingReadClass(args.limit),
      async run({ limit, offset }, { whose, named }) {
        const page = { limit, offset };
        const approvals = await services.bookings.pendingApprovals({ ...page, person: whose?.id ?? null });
        return { result: { ...(named ? { person: named } : {}), approvals: approvals.map(request => ({ ...request, inviteeName: resourceText(request.inviteeName), eventTitle: resourceText(request.eventTitle) })), ...page } };
      },
    }),
  ];
}
