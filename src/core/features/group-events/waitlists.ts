import { hostDateForInstant, type AvailabilityService } from "../availability";
import type { EventTypeRecord, EventTypesService } from "../event-types";
import type { HostProfileService } from "../host-profile";
import { hasSupportedInstantPrecision } from "../../shared/instants";
import type { GroupWaitlistRepository, WaitlistSlot } from "./waitlist-repository";
import { waitlistToken } from "./waitlist-mail";

const offerWindowMs = 30 * 60_000;

function placement(event: EventTypeRecord, slot: { startAt: string; endAt: string }) {
  return {
    eventId: event.id, startAt: slot.startAt, endAt: slot.endAt,
    occupiedStartAt: new Date(Date.parse(slot.startAt) - event.beforeBufferMinutes * 60_000).toISOString(),
    occupiedEndAt: new Date(Date.parse(slot.endAt) + event.afterBufferMinutes * 60_000).toISOString(),
  };
}

export class GroupWaitlists {
  constructor(
    private readonly repository: GroupWaitlistRepository,
    private readonly availability: AvailabilityService,
    private readonly profiles: HostProfileService,
    private readonly eventTypes: EventTypesService,
    private readonly secret: string,
  ) {}

  async join(handle: string, slug: string, startAt: string, email: string, timezone: string) {
    if (!Number.isFinite(Date.parse(startAt)) || !hasSupportedInstantPrecision(startAt)) return false;
    startAt = new Date(startAt).toISOString();
    const [profile, event] = await Promise.all([this.profiles.getPublicProfile(handle), this.eventTypes.resolvePublishedEventForPublicRequest(slug)]);
    if (!profile || !event?.groupWaitlistEnabled) return false;
    const now = new Date();
    const result = await this.availability.listPublicWeek(handle, slug, hostDateForInstant(startAt, profile.timezone), undefined, now);
    const slot = result && "state" in result && result.state === "available" && result.waitlistSlots?.find(candidate => candidate.startAt === startAt);
    return Boolean(slot && await this.repository.join(placement(event, slot), email, timezone, now.toISOString()));
  }

  async resolve(handle: string, slug: string, token: string) {
    const match = /^([0-9A-Z]{26})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!match || await waitlistToken(match[1], this.secret) !== match[2]) return { kind: "not_found" as const };
    const [entry, profile] = await Promise.all([this.repository.activeOffer(match[1]), this.profiles.getPublicProfile(handle)]);
    if (!profile) return { kind: "not_found" as const };
    if (!entry) return { kind: "expired" as const };
    if (entry.slug !== slug) return { kind: "not_found" as const };
    return { kind: "active" as const, entry };
  }

  async advance(slot?: WaitlistSlot, now = new Date()) {
    const due = await this.repository.due(slot);
    if (!due.length) return;
    const host = await this.profiles.getProfile();
    const profile = host && await this.profiles.getPublicProfile(host.handle);
    if (!profile) return;
    for (const entry of due) {
      const event = await this.eventTypes.resolvePublishedEventForPublicRequest(entry.slug);
      if (!event?.groupWaitlistEnabled || event.id !== entry.eventId) continue;
      const verified = await this.availability.verifyResolvedPublicSelection(profile, event, entry.startAt, now, undefined, undefined, undefined, entry.startAt);
      if (verified.kind !== "valid") continue;
      const deadline = Date.parse(entry.startAt) - event.minimumNoticeMinutes * 60_000;
      const expiresAt = new Date(Math.min(deadline, now.getTime() + offerWindowMs)).toISOString();
      await this.repository.promote(entry.id, placement(event, verified.slot), expiresAt, now.toISOString());
    }
  }
}
