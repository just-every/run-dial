import type { AvailabilityService } from "../availability";
import type { EventTypeRecord, EventTypesService } from "../event-types";
import type { HostProfileService } from "../host-profile";
import { hasSupportedInstantPrecision } from "../../shared/instants";
import { createOpaqueToken, hashToken } from "../../platform/auth/tokens";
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

  private async fullSlot(handle: string, slug: string, startAt: string, now: Date) {
    if (!Number.isFinite(Date.parse(startAt)) || !hasSupportedInstantPrecision(startAt)) return undefined;
    startAt = new Date(startAt).toISOString();
    const [profile, event] = await Promise.all([this.profiles.getPublicProfile(handle), this.eventTypes.resolvePublishedEventForPublicRequest(slug)]);
    if (!profile || !event?.groupWaitlistEnabled) return undefined;
    const slot = await this.availability.findWaitlistSlot(event, profile.timezone, startAt, now);
    return slot ? placement(event, slot) : undefined;
  }

  async issueSignup(handle: string, slug: string, startAt: string) {
    const now = new Date();
    const slot = await this.fullSlot(handle, slug, startAt, now);
    if (!slot) return undefined;
    const nonce = createOpaqueToken();
    const expiresAt = new Date(now.getTime() + 5 * 60_000).toISOString();
    await this.repository.issueSignup(slot, await hashToken(nonce, this.secret), now.toISOString(), expiresAt);
    return { nonce, expiresAt };
  }

  async join(handle: string, slug: string, startAt: string, email: string, timezone: string, nonce: string) {
    const now = new Date();
    const slot = await this.fullSlot(handle, slug, startAt, now);
    return Boolean(slot && await this.repository.join(slot, email, timezone, await hashToken(nonce, this.secret), now.toISOString()));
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
    if (!slot) await this.repository.expireSignups(now.toISOString());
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
