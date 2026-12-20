import type { ResourceDefinition, Runtime } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { bookingResources } from "./resource-bookings";
import { peopleResources } from "./resource-people";
import { schedulingResources } from "./resource-scheduling";

export function dialResources(services: AppServices, runtime: Runtime): ResourceDefinition[] {
  return [...schedulingResources(services, runtime), ...bookingResources(services), ...peopleResources(services, runtime)];
}
