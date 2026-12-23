import { datePlus, hostDateForInstant } from "../availability";
import { hostDateFilterBounds } from "../bookings";
import type { HostProfileService } from "../host-profile";
import type { PaymentsService } from "../payments";
import type { PersonRef } from "../../shared/people-sql";
import { reportTileKeys, type ReportTileKey, type SchedulingReport } from "./catalog";
import { ReportFactsRepository } from "./facts";
import { buildSchedulingReport } from "./scheduling-report";
import type { ReportPeriod } from "./schema";

/** `person` reads one person's report in their own zone: null is the first person. Without it, everybody's in the first person's zone. */
type ScopedPeriod = ReportPeriod & { nativeHostOnly?: boolean; person?: PersonRef | null };

/** REPORT-001: scheduling analytics for this install, or for one person who takes bookings here (TEAM-001). Roles arrive with TEAM-002 and OPER-001. */
export class ReportsService {
  constructor(private readonly facts: ReportFactsRepository, private readonly profiles: Pick<HostProfileService, "getProfile">, private readonly currency: Pick<PaymentsService["currency"], "current">) {}

  async report(period: ScopedPeriod, now = new Date()) {
    const resolved = await this.resolve(period, now);
    if (resolved.kind !== "resolved") return resolved;
    const report: SchedulingReport = {
      period: { fromDate: resolved.fromDate, throughDate: resolved.throughDate, timezone: resolved.timezone },
      eventTypeId: period.eventTypeId ?? null,
      ...(period.utm_campaign ? { utm_campaign: period.utm_campaign } : {}),
      tiles: resolved.tiles,
    };
    return { kind: "report" as const, report };
  }

  /** The booking IDs one tile, or one bucket of it, counts: what a drill-through lists. */
  async members(period: ScopedPeriod, tile: ReportTileKey, bucket: string | undefined, now = new Date()) {
    const resolved = await this.resolve(period, now);
    if (resolved.kind !== "resolved") return resolved;
    return { kind: "members" as const, ids: resolved.members.get(bucket ? `${tile}|${bucket}` : tile) ?? [] };
  }

  private async resolve(period: ScopedPeriod, now: Date) {
    const profile = await this.profiles.getProfile(period.person ? { person: period.person } : undefined);
    if (!profile) return { kind: "host_profile_required" as const };
    const throughDate = period.throughDate ?? hostDateForInstant(now.toISOString(), profile.timezone);
    const fromDate = period.fromDate ?? datePlus(throughDate, -29);
    if (fromDate > throughDate) return { kind: "invalid_period" as const };
    const { from, to } = hostDateFilterBounds(fromDate, throughDate, profile.timezone) as { from: string; to: string };
    const scope = { ...period, person: period.person === undefined ? undefined : period.person?.id ?? null };
    const [facts, creditSales, currency] = await Promise.all([this.facts.facts({ from, to }, scope), this.facts.creditSales({ from, to }, scope), this.currency.current()]);
    const built = buildSchedulingReport(facts, { timezone: profile.timezone, from, to, now: now.toISOString(), currency, creditSales });
    return { kind: "resolved" as const, fromDate, throughDate, timezone: profile.timezone, ...built };
  }
}

export { reportTileKeys };
