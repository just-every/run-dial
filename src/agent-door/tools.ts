import { handoffTool, type CaptureOffer } from "./offer-handoff";
import { offerTool } from "./offer-create";
import { offerReads } from "./offer-reads";
import type { AppServices } from "../core/app/services";
import { schedulingTools } from "./scheduling-tools";
import { bookingTools } from "./booking-tools";
import type { AgentMail } from "./booking-actions";
import { workspaceTools } from "./workspace-tools";
import { paymentTools } from "./payment-tools";
import { outsideTool } from "./outside";
import { outsideEvents } from "../core/features/bookings/outside";
import { requireNativeOwner } from "../core/features/operators/authority";

/** Native synchronous registry. Queued effects and provider administration are undeclared. */
export function dialTools(services: AppServices, capture?: CaptureOffer, mail?: AgentMail) {
  return [...schedulingTools(services), ...bookingTools(services, mail), ...workspaceTools(services), ...paymentTools(services),
    ...offerReads(services), offerTool(services, "three"), offerTool(services, "variable"), handoffTool(services, capture),
    outsideTool("dial", ["BOOK-010", "REQUEST-003"], async (query, ctx) => { await requireNativeOwner(ctx.db, ctx.person.id); return outsideEvents(ctx.db, query); })];
}
