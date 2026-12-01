import { hostDateForInstant } from "../availability";
import type { HostProfileService } from "../host-profile";
import { nextReportBoundary, previousReportPeriod } from "./schedule-cadence";
import { scheduledReportMail } from "./schedule-mail";
import { ReportScheduleRepository } from "./schedule-repository";
import type { ReportCadence } from "./schedule-types";
import type { ReportsService } from "./service";

export class ReportSchedulesService {
  constructor(
    private readonly repository: ReportScheduleRepository,
    private readonly reports: ReportsService,
    private readonly profiles: Pick<HostProfileService, "getProfile">,
    private readonly appUrl: string,
    private readonly clock = async () => new Date(),
  ) {}

  list() { return this.repository.list(); }

  async create(operatorId: string, input: { cadence: ReportCadence; eventTypeId?: string; recipientIds: string[] }) {
    const profile = await this.profiles.getProfile();
    if (!profile) return { kind: "host_profile_required" as const };
    const now = (await this.clock()).toISOString();
    const nextOn = nextReportBoundary(input.cadence, hostDateForInstant(now, profile.timezone));
    const id = await this.repository.create(operatorId, input, nextOn, now);
    return id ? { kind: "created" as const, id } : { kind: "invalid_schedule" as const };
  }

  async disable(id: string) { return this.repository.disable(id, (await this.clock()).toISOString()); }

  async sweep(now = new Date()) {
    const profile = await this.profiles.getProfile();
    if (!profile) return;
    const instant = now.toISOString();
    const failures: Error[] = [];
    for (const schedule of await this.repository.due(hostDateForInstant(instant, profile.timezone))) {
      try {
        const period = previousReportPeriod(schedule.cadence, schedule.nextOn);
        const result = await this.reports.report({ ...period, eventTypeId: schedule.eventTypeId ?? undefined }, now);
        if (result.kind !== "report") throw new Error(result.kind);
        const eventTitle = schedule.eventTypeTitle ?? (schedule.eventTypeId ? "Deleted event type" : "All event types");
        const message = scheduledReportMail(this.appUrl, schedule.cadence, eventTitle, result.report);
        await this.repository.dispatch(schedule, nextReportBoundary(schedule.cadence, schedule.nextOn), instant, message);
      } catch (cause) {
        failures.push(new Error(`Could not dispatch report schedule ${schedule.id} for ${schedule.nextOn}`, { cause }));
      }
    }
    if (failures.length) throw new AggregateError(failures, "Some scheduled reports could not be dispatched");
  }
}
