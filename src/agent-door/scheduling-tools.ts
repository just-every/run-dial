import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { availabilityTools } from "./availability-tools";
import { calendarTools } from "./calendar-tools";
import { eventTools } from "./event-tools";
import { peopleTools } from "./people-tools";
import { sharedPageTools } from "./shared-page-tools";

/** Native scheduling commands; avatar files and OAuth remain their native doors. */
export function schedulingTools(services: AppServices): ToolDefinition[] {
  return [...peopleTools(services), ...eventTools(services), ...availabilityTools(services), ...sharedPageTools(services), ...calendarTools(services)];
}
