import { handoffTool, type CaptureOffer } from "./offer-handoff";
import { offerTool } from "./offer-create";
import { offerReads } from "./offer-reads";
import type { AppServices } from "../core/app/services";
import { schedulingTools } from "./scheduling-tools";
import { bookingTools } from "./booking-tools";
import { workspaceTools } from "./workspace-tools";
import { paymentTools } from "./payment-tools";

/** Native synchronous registry. Queued effects and provider administration are undeclared. */
export function dialTools(services: AppServices, capture?: CaptureOffer, mailQueued?: () => void) {
  return [...schedulingTools(services), ...bookingTools(services, mailQueued), ...workspaceTools(services), ...paymentTools(services),
    ...offerReads(services), offerTool(services, "three"), offerTool(services, "variable"), handoffTool(services, capture)];
}
