import type { z } from "zod";
import type { AppServices } from "../../app/services";
import type { PersonRef } from "../../shared/people-sql";
import { hostDateFilterBounds } from "./operator-date-filters";
import { operatorListSchema } from "./operator-query-schema";
export { instantSchema, operatorListSchema } from "./operator-query-schema";

/** Both the workspace and its CSV use the same validated filters and host-date boundaries. For one person, dates are in their zone; null is the first. */
export async function resolveOperatorBookingQuery(services: AppServices, query: z.infer<typeof operatorListSchema>, person?: PersonRef | null) {
  const { fromDate, throughDate, report, bucket, utm_campaign, periodFrom, periodThrough, ...filters } = query;
  const profile = await services.hostProfile.getProfile(person ? { person } : undefined);
  const drill = report ? await services.reports.members({ fromDate: periodFrom, throughDate: periodThrough, utm_campaign, eventTypeId: filters.eventTypeId, person }, report, bucket) : undefined;
  if (drill && drill.kind !== "members") return drill;
  if ((fromDate || throughDate) && !profile) return { kind: "host_profile_required" as const };
  const bounds = profile ? hostDateFilterBounds(fromDate, throughDate, profile.timezone) : {};
  return { kind: "filters" as const, timezone: profile?.timezone, filters: { ...filters, ...bounds, ...(person === undefined ? {} : { person: person?.id ?? null }), ...(drill ? { ids: drill.ids } : {}) } };
}
