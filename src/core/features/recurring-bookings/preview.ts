import { AvailabilityRepository, AvailabilityService, datePlus, hostDateForInstant, wallClockInstants, zonedParts } from "../availability";
import type { EventTypesService } from "../event-types";
import type { HostProfileService } from "../host-profile";
import type { RecurringPreviewInput } from "./input";
import { supportsWeeklySeries } from "./eligibility";
import type { WeeklyOccurrence } from "./types";

type PreviewDependencies = { eventTypes: EventTypesService; hostProfile: HostProfileService };

/** Advisory only: no booking command, provider capability or persistent state is used. */
export async function previewWeeklySeries(db: D1Database, services: PreviewDependencies, handle: string, slug: string, proposal: RecurringPreviewInput, now = new Date()) {
  const [profile, closureRevision] = await Promise.all([
    services.hostProfile.getPublicProfile(handle),
    db.prepare("SELECT updated_at FROM availability_schedules WHERE is_default=1").first<string>("updated_at"),
  ]);
  const event = profile && await services.eventTypes.resolvePublishedEventForPublicRequest(slug, profile);
  if (!profile || !event) return { kind: "not_found" as const };
  if (!await supportsWeeklySeries(db, event)) return { kind: "unsupported" as const };

  const first = new Date(proposal.startAt), zone = event.bookingPolicy?.lockedTimezone ?? proposal.inviteeTimezone;
  const firstDate = hostDateForInstant(first.toISOString(), zone), local = zonedParts(first, zone);
  const starts: string[] = [];
  for (let index = 0; index < proposal.count; index++) {
    const date = datePlus(firstDate, index * 7);
    // A skipped local time is refused; an ambiguous future time uses its earlier instant.
    const instant = index === 0 ? first : wallClockInstants(date, local.hour * 60 + local.minute, zone)[0];
    if (!instant || instant.getUTCFullYear() > 9999) return { kind: "invalid_time" as const };
    starts.push(instant.toISOString());
  }

  // Read only the persisted no-calendar mode, never a provider adapter. Recheck
  // inside each availability read so a newly connected calendar stays fail-closed.
  const availability = new AvailabilityService(new AvailabilityRepository(db), services.hostProfile, services.eventTypes, {
    readBusy: async () => await db.prepare("SELECT 1 FROM calendar_connections WHERE status<>'disconnected' LIMIT 1").first()
      ? { kind: "unavailable", code: "recurring_calendar_unsupported" }
      : { kind: "ok", calendarRequired: false, observedAt: now.toISOString(), intervals: [] },
  });
  const occurrences: WeeklyOccurrence[] = [];
  const availableStarts: Array<Set<string>> = [];
  for (const [index, startAt] of starts.entries()) {
    const week = hostDateForInstant(startAt, profile.timezone);
    const result = await availability.listResolvedPublicWeek(event, profile.timezone, week, now);
    if (result.state !== "available") return { kind: "unavailable" as const };
    const candidates = result.slots.filter(slot => slot.startAt === startAt || !starts.includes(slot.startAt));
    const candidateStarts = new Set(candidates.map(slot => slot.startAt));
    availableStarts.push(candidateStarts);
    const available = candidateStarts.has(startAt);
    // The booking selection authorizes the first time. A different first time
    // needs a fresh selection and becomes the anchor for the rest of the series.
    const alternatives = available || index === 0 ? [] : candidates
      .sort((left, right) => Math.abs(Date.parse(left.startAt) - Date.parse(startAt)) - Math.abs(Date.parse(right.startAt) - Date.parse(startAt))
        || left.startAt.localeCompare(right.startAt))
      .slice(0, 3).map(({ startAt, endAt }) => ({ startAt, endAt }));
    occurrences.push({ proposed: { startAt, endAt: new Date(Date.parse(startAt) + event.durationMinutes * 60_000).toISOString() }, available, alternatives });
  }
  return { kind: "preview" as const, occurrences, availableStarts, event, profile, closureRevision };
}

export type WeeklyPreviewResult = Awaited<ReturnType<typeof previewWeeklySeries>>;
