import { deriveOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { createId } from "../../shared/ids";
import { hostDateForInstant } from "../availability";
import { resolveBookingLocation } from "../event-types";
import type { ProfileRecord } from "../host-profile";
import type { RecurringConfirmationInput } from "../recurring-bookings/input";
import type { previewWeeklySeries } from "../recurring-bookings/preview";
import { hashConfirmationPayload } from "./confirmation-payload";
import type { BookingsRepository } from "./repository";
import { validateInvitee, type BookingClaim, type BookingConfirmation, type BookingRecord } from "./types";

type Dependencies = {
  repository: BookingsRepository;
  secret: string;
  manageLifetimeMs: number;
  profile: ProfileRecord;
  preview: (now: Date) => ReturnType<typeof previewWeeklySeries>;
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
  const payloadHash = await hashConfirmationPayload({
    flow: "weekly", slug: input.slug, startAt: input.startAt, starts: input.starts, inviteeTimezone: input.inviteeTimezone,
    name: input.name.trim(), email: input.email.trim().toLowerCase(), answers: input.answers,
  });
  const manageToken = (index: number) => deriveOpaqueToken(input.nonce, secret, `weekly-booking-manage.v1:${index}`);
  async function replay(current = nonce) {
    if (!current?.consumedAt) return;
    if (current.payloadHash !== payloadHash) return { kind: "payload_mismatch" as const };
    const booking = await repository.getByConsumedNonce(current);
    if (!booking || booking.eventSlug !== input.slug || !await repository.getActiveManageTokenId(booking.id)) return { kind: "invalid_nonce" as const };
    // A consumed selection must never restore a rotated manage capability.
    const token = await manageToken(0);
    const access = await repository.findManageToken(await hashToken(token, secret), new Date().toISOString());
    return access?.status === "active" ? { kind: "replayed" as const, booking: await deps.receipt(booking, token) } : { kind: "invalid_nonce" as const };
  }
  if (nonce.consumedAt) return (await replay()) ?? { kind: "invalid_nonce" as const };
  const now = new Date();
  const timestamp = now.toISOString();
  if (nonce.expiresAt <= timestamp) return { kind: "expired_nonce" as const };
  const preview = await deps.preview(now);
  if (preview.kind !== "preview") return preview;
  if (preview.event.id !== eventId || preview.profile.id !== profile.id) return { kind: "invalid_nonce" as const };
  const event = resolveBookingLocation(preview.event, {});
  const invitee = event && validateInvitee(event, input);
  if (!event || !invitee) return { kind: "invalid_answers" as const };

  const chosen = preview.occurrences.map((occurrence, index) =>
    (occurrence.available ? [occurrence.proposed] : occurrence.alternatives)
      .find(time => time.startAt === new Date(input.starts[index]).toISOString()));
  if (chosen.some((time, index) => !time || (index > 0 && time.startAt <= (chosen[index - 1]?.startAt ?? "")))) {
    return (await replay(await repository.getNonce(nonceHash))) ?? { kind: "slot_taken" as const };
  }
  if (await repository.isBlocked(invitee.email)) return { kind: "blocked" as const };
  const times = chosen.filter(time => time !== undefined);
  const manageTokenExpiresAt = new Date(Date.parse(times.at(-1)!.startAt) + deps.manageLifetimeMs).toISOString();
  const claims = await Promise.all(times.map(async (time, index): Promise<BookingClaim> => {
    const token = await manageToken(index);
    const claim = {
      bookingId: createId(), occurrenceId: createId(), manageTokenId: createId(),
      nonceId: nonce.id, nonceHash, payloadHash,
      manageTokenHash: await hashToken(token, secret), manageTokenExpiresAt,
      event, invitee, selection: { ...time, inviteeTimezone: input.inviteeTimezone },
      hostTimezone: profile.timezone, hostDate: hostDateForInstant(time.startAt, profile.timezone),
      occupiedStartAt: new Date(Date.parse(time.startAt) - event.beforeBufferMinutes * 60_000).toISOString(),
      occupiedEndAt: new Date(Date.parse(time.endAt) + event.afterBufferMinutes * 60_000).toISOString(),
      now: timestamp, calendarPayload: undefined,
    };
    return { ...claim, emails: await deps.emails(claim, token) };
  }));
  if (!await repository.claimWeeklySeries(claims, profile.handle)) {
    return (await replay(await repository.getNonce(nonceHash))) ?? { kind: "slot_taken" as const };
  }
  const first = await repository.getById(claims[0].bookingId);
  if (!first) throw new Error("The confirmed series did not return its first booking.");
  return { kind: "created" as const, booking: await deps.receipt(first, await manageToken(0)) };
}
