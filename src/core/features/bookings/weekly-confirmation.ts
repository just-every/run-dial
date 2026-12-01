import { deriveOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { createId } from "../../shared/ids";
import { hostDateForInstant } from "../availability";
import { resolveBookingLocation } from "../event-types";
import type { RoutingRepository } from "../routing";
import type { ProfileRecord } from "../host-profile";
import type { RecurringConfirmationInput, WeeklyPreviewResult } from "../recurring-bookings";
import { hashConfirmationPayload } from "./confirmation-payload";
import { bookingRedirect, cleanAttribution } from "./link-context";
import type { BookingsRepository } from "./repository";
import { validateInvitee, type BookingClaim, type BookingConfirmation, type BookingRecord } from "./types";

type Dependencies = {
  repository: BookingsRepository;
  secret: string;
  manageLifetimeMs: number;
  profile: ProfileRecord;
  routing?: RoutingRepository;
  preview: (now: Date) => Promise<WeeklyPreviewResult>;
  emails: (claim: Omit<BookingClaim, "emails">, token: string) => Promise<BookingClaim["emails"]>;
  receipt: (booking: BookingRecord, token: string) => Promise<BookingConfirmation>;
};

export async function confirmWeeklySeries(deps: Dependencies, input: RecurringConfirmationInput & { slug: string }) {
  const { profile, repository, secret } = deps;
  const nonceHash = await hashToken(input.nonce, secret);
  const nonce = await repository.getNonce(nonceHash);
  if (!nonce || nonce.purpose !== "confirm" || nonce.linkId || nonce.selectionStartAt !== input.startAt || nonce.inviteeTimezone !== input.inviteeTimezone) {
    return { kind: "invalid_nonce" as const };
  }
  const eventId = nonce.eventTypeId;
  const attribution = cleanAttribution(input.attribution);
  const payloadHash = await hashConfirmationPayload({
    flow: "weekly", slug: input.slug, startAt: input.startAt, starts: input.starts, inviteeTimezone: input.inviteeTimezone,
    name: input.name.trim(), email: input.email.trim().toLowerCase(), answers: input.answers,
    ...(input.routeToken ? { routeToken: input.routeToken } : {}),
    ...(input.preferences ? { preferences: input.preferences } : {}),
    ...(Object.keys(attribution).length ? { attribution } : {}),
    ...(input.clickIds && Object.keys(input.clickIds).length ? { clickIds: input.clickIds } : {}),
  });
  const manageToken = (index: number) => deriveOpaqueToken(input.nonce, secret, `weekly-booking-manage.v1:${index}`);
  async function replay(current: Awaited<ReturnType<BookingsRepository["getNonce"]>>) {
    if (!current?.consumedAt) return;
    if (current.payloadHash !== payloadHash) return { kind: "payload_mismatch" as const };
    // A consumed selection must never restore a rotated manage capability.
    const token = await manageToken(0);
    const access = await repository.findManageToken(await hashToken(token, secret), new Date().toISOString());
    if (!access || access.status !== "active" || access.booking.id !== current.resultBookingId || access.booking.eventSlug !== input.slug) return { kind: "invalid_nonce" as const };
    return { kind: "replayed" as const, booking: await deps.receipt(access.booking, token) };
  }
  if (nonce.consumedAt) return (await replay(nonce)) ?? { kind: "invalid_nonce" as const };
  const now = new Date();
  const timestamp = now.toISOString();
  if (nonce.expiresAt <= timestamp) return { kind: "expired_nonce" as const };
  const preview = await deps.preview(now);
  if (preview.kind !== "preview") return preview;
  if (preview.event.id !== eventId || preview.profile.id !== profile.id) return { kind: "invalid_nonce" as const };
  const event = resolveBookingLocation(preview.event, {});
  const invitee = event && validateInvitee(event, input);
  if (!event || !invitee) return { kind: "invalid_answers" as const };
  const route = input.routeToken && await deps.routing?.bookingHandoff(await hashToken(input.routeToken, secret), event.id, profile.id, timestamp);
  if (input.routeToken && !route) return { kind: "invalid_routing_handoff" as const };

  const starts = input.starts.map(value => new Date(value).toISOString());
  if (starts[0] !== nonce.selectionStartAt || preview.occurrences[0].proposed.endAt !== nonce.selectionEndAt) {
    return { kind: "invalid_nonce" as const };
  }
  if (starts.some((start, index) => !preview.availableStarts[index].has(start) || (index > 0 && start <= starts[index - 1]))) {
    return (await replay(await repository.getNonce(nonceHash))) ?? { kind: "slot_taken" as const };
  }
  if (await repository.isBlocked(invitee.email)) return { kind: "blocked" as const };
  const times = starts.map(startAt => ({ startAt, endAt: new Date(Date.parse(startAt) + event.durationMinutes * 60_000).toISOString() }));
  const claims = await Promise.all(times.map(async (time, index): Promise<BookingClaim> => {
    const token = await manageToken(index);
    const bookingId = createId();
    const selection = { ...time, inviteeTimezone: input.inviteeTimezone };
    const claim = {
      bookingId, occurrenceId: createId(), manageTokenId: createId(),
      nonceId: nonce.id, nonceHash, payloadHash,
      manageTokenHash: await hashToken(token, secret),
      manageTokenExpiresAt: new Date(Date.parse(time.startAt) + deps.manageLifetimeMs).toISOString(),
      attribution,
      ...(index === 0 ? { clickIds: input.clickIds, postBookingRedirectUrl: bookingRedirect({ event, selection, redirect: route ? route.redirect : undefined, invitee, hostName: profile.name, bookingId, attribution }) } : {}),
      event, invitee, selection, preferences: input.preferences,
      hostTimezone: profile.timezone, hostDate: hostDateForInstant(time.startAt, profile.timezone),
      occupiedStartAt: new Date(Date.parse(time.startAt) - event.beforeBufferMinutes * 60_000).toISOString(),
      occupiedEndAt: new Date(Date.parse(time.endAt) + event.afterBufferMinutes * 60_000).toISOString(),
      now: timestamp, calendarPayload: undefined,
    };
    return { ...claim, emails: await deps.emails(claim, token) };
  }));
  if (!await repository.claimWeeklySeries(claims, profile.handle, preview.closureRevision)) {
    return (await replay(await repository.getNonce(nonceHash))) ?? { kind: "slot_taken" as const };
  }
  const first = await repository.getById(claims[0].bookingId);
  if (!first) throw new Error("The confirmed series did not return its first booking.");
  return { kind: "created" as const, booking: await deps.receipt(first, await manageToken(0)) };
}
