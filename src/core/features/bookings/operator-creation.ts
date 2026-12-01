import { offeredLocations, resolveBookingLocation } from "../event-types";
import { hasSupportedInstantPrecision } from "../../shared/instants";
import type { AvailabilityService, SlotExclusion } from "../availability";
import { hostDateForInstant } from "../availability";
import type { EventTypeRecord } from "../event-types";
import type { ProfileRecord } from "../host-profile";
import { createOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { createId, nowIso } from "../../shared/ids";
import { isCanonicalIanaTimeZone } from "../../shared/scheduling";
import type { RuntimeEnvironment } from "../../shared/runtime-env";
import type { PollBookingSource } from "./poll-claim";
import { intervalDuration } from "./duration";
import { operatorCreationIdentity, type OperatorCreationPayload } from "./operator-creation-receipts";
import type { BookingsRepository } from "./repository";
import { foldBookingSearch } from "./search/case-fold.mjs";
import { validateInvitee, type BookingEmail, type BookingRecord, type ValidatedInvitee } from "./types";

export type OperatorBookingCreateResult =
  | { kind: "created" | "replayed"; booking: BookingRecord }
  | { kind: "not_found" | "invalid_timezone" | "invalid_answers" | "calendar_unavailable" | "slot_taken" | "blocked" | "payload_mismatch" | "attempt_erased" | "invalid_duration" }
  | { kind: "slot_invalid"; exclusions: SlotExclusion[] };
type CreationDependencies = {
  repository: BookingsRepository; availability: AvailabilityService; runtime: RuntimeEnvironment;
  confirmationEmails(input: { profile: ProfileRecord; event: EventTypeRecord; invitee: ValidatedInvitee; startAt: string; endAt: string; inviteeTimezone: string; browserTimezone?: string | null; manageToken: string; bookingId: string; occurrenceId: string; calendarRequired?: boolean }): Promise<BookingEmail[]>;
};
const manageTokenLifetimeMs = 90 * 24 * 60 * 60 * 1000;

export async function recoverOperatorBooking(dependencies: Pick<CreationDependencies, "repository" | "runtime">, input: OperatorCreationPayload) {
  const identity = await operatorCreationIdentity(input, dependencies.runtime.SESSION_SECRET);
  if (!identity) return undefined;
  const receipt = await dependencies.repository.operatorCreationReceipt(identity.keyHash);
  if (receipt && receipt.operatorId === input.operatorId) {
    if (receipt.payloadHash !== identity.payloadHash) return { kind: "payload_mismatch" as const };
    const booking = await dependencies.repository.getById(receipt.bookingId);
    if (booking) return { kind: "replayed" as const, booking };
  }
  return await dependencies.repository.operatorCreationErased(identity.keyHash, input.operatorId) ? { kind: "attempt_erased" as const } : undefined;
}

export async function createOperatorBooking(dependencies: CreationDependencies, input: OperatorCreationPayload, poll?: PollBookingSource): Promise<OperatorBookingCreateResult> {
  if (!isIsoInstant(input.startAt) || !hasSupportedInstantPrecision(input.startAt) || !isCanonicalIanaTimeZone(input.inviteeTimezone)) return { kind: "invalid_timezone" };
  const prior = await recoverOperatorBooking(dependencies, input);
  if (prior) return prior;
  const creationIdentity = await operatorCreationIdentity(input, dependencies.runtime.SESSION_SECRET);
  const duration = poll ? intervalDuration(poll.candidate.startAt, poll.candidate.endAt) : input.durationMinutes;
  const selection = await dependencies.availability.verifyOperatorSelection(input.eventTypeId, input.startAt, { overrideNoticeAndHorizon: input.overrideNoticeAndHorizon }, new Date(), undefined, duration, undefined, poll?.holdLinkId ?? undefined);
  if (selection.kind !== "valid") return await recoverOperatorBooking(dependencies, input) ?? selection;
  if (poll && (selection.event.status !== "published" || selection.slot.endAt !== poll.candidate.endAt)) return { kind: "slot_taken" };
  const event = resolveBookingLocation(selection.event, {
    locationId: input.locationId ?? (poll ? offeredLocations(selection.event)[0]?.id : undefined),
    locationInput: input.locationInput,
  });
  if (!event) return { kind: "invalid_answers" };
  const invitee = validateInvitee(event, { name: input.name, email: input.email, answers: input.answers }, poll ? 180 : undefined);
  if (!invitee) return await recoverOperatorBooking(dependencies, input) ?? { kind: "invalid_answers" };
  if (poll) invitee.guests = poll.participants.slice(1).map(person => person.email);
  const limits = await dependencies.repository.limitExclusions(selection.event.id, selection.profile.timezone, selection.slot.startAt, selection.slot.endAt, invitee.email);
  if (limits.length) return await recoverOperatorBooking(dependencies, input) ?? { kind: "slot_invalid", exclusions: limits };
  if (await dependencies.repository.isBlocked(invitee.email)) return await recoverOperatorBooking(dependencies, input) ?? { kind: "blocked" };
  const browserTimezone = input.requestId ? await dependencies.repository.requestBrowserTimezone(input.requestId) : null;
  const bookingId = createId();
  const occurrenceId = createId();
  const manageTokenId = createId();
  const manageToken = createOpaqueToken();
  const now = nowIso();
  const emails = await dependencies.confirmationEmails({ profile: selection.profile, event, invitee, startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone, browserTimezone, manageToken, bookingId, occurrenceId, calendarRequired: selection.calendarRequired });
  // A participant who is also an operator gets just the participant confirmation.
  const participantEmails = new Set(poll?.participants.map(person => person.email));
  const claim = await dependencies.repository.claimForOperator({
    bookingId,
    creationIdentity,
    poll,
    requestId: input.requestId,
    occurrenceId,
    manageTokenId,
    hostName: selection.profile.name,
    manageTokenHash: await hashToken(manageToken, dependencies.runtime.SESSION_SECRET),
    manageTokenExpiresAt: new Date(Date.parse(selection.slot.startAt) + manageTokenLifetimeMs).toISOString(),
    event,
    invitee,
    selection: { startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone },
    hostTimezone: selection.profile.timezone,
    hostDate: hostDateForInstant(selection.slot.startAt, selection.profile.timezone),
    occupiedStartAt: new Date(Date.parse(selection.slot.startAt) - selection.event.beforeBufferMinutes * 60_000).toISOString(),
    occupiedEndAt: new Date(Date.parse(selection.slot.endAt) + selection.event.afterBufferMinutes * 60_000).toISOString(),
    now,
    calendarPayload: selection.calendarRequired !== false ? { bookingId, occurrenceId, icalUid: `dial-${bookingId}@dial`, eventTitle: selection.event.title, startAt: selection.slot.startAt, endAt: selection.slot.endAt, hostTimezone: selection.profile.timezone, lockedTimezone: selection.event.bookingPolicy?.lockedTimezone, invitee: { name: invitee.name, email: invitee.email }, location: event.locationValue, locationType: event.locationType } : undefined,
    emails: emails.filter(email => email.recipientRole !== "operator" || !participantEmails.has(foldBookingSearch(email.to))),
  }, input.operatorId);
  if (claim !== "claimed") return await recoverOperatorBooking(dependencies, input) ?? { kind: claim };
  const booking = await dependencies.repository.getById(bookingId);
  return booking ? { kind: "created", booking } : await recoverOperatorBooking(dependencies, input) ?? { kind: "slot_taken" };
}

function isIsoInstant(value: string) { return Number.isFinite(Date.parse(value)) && value.endsWith("Z"); }
