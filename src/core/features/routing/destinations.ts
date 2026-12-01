import { redirectConfigIssue, type EventTypesService } from "../event-types";
import { configuredOutcomes, eventOutcome } from "./evaluation";
import type { RoutingRepository } from "./repository";
import type { BookingMapping, ResolvedOutcome, RoutingForm, RoutingOutcome } from "./types";

export async function invalidDestination(config: RoutingForm, routing: RoutingRepository, events: EventTypesService) {
  const hosted = "hosted" in config && Boolean(config.hosted);
  for (const { path, outcome } of configuredOutcomes(config)) {
    const event = eventOutcome(outcome);
    if (!event) continue;
    const rule = hosted && "defaultMessage" in config ? config.rules.find(candidate => candidate.id === path) : undefined;
    const mappings = rule && "bookingMappings" in rule ? rule.bookingMappings : undefined;
    const target = await routing.target(event.eventTypeId, event.teamId, hosted);
    if (mappings?.length && !await routing.target(event.eventTypeId, event.teamId, true, mappings)) {
      return { path, code: "routing_mapping_invalid", message: "Map answers to text questions on the selected event." };
    }
    if (!target) return { path, message: "Choose a published event belonging to the selected team." };
    if (event.postBookingRedirect) {
      const details = await events.getEventType(event.eventTypeId);
      if (!details || details.status !== "published") return { path, message: "Choose a published event." };
      const issue = redirectConfigIssue(event.postBookingRedirect, details.questions);
      if (issue) return { path: `${path}.postBookingRedirect.${issue.path.join(".")}`, message: issue.message };
    }
  }
}

export async function resolveOutcome(routing: RoutingRepository, outcome: RoutingOutcome, bookable = false, mappings?: BookingMapping[]): Promise<ResolvedOutcome | undefined> {
  if (outcome.kind === "message") return { message: outcome.message };
  if (outcome.kind === "url") return { redirectUrl: outcome.url };
  const target = await routing.target(outcome.eventTypeId, outcome.teamId, bookable, mappings);
  if (target) return { eventTypeId: outcome.eventTypeId, bookingPath: `/book/${target.handle}/${target.slug}` };
}
