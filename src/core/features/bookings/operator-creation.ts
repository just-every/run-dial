import type { BookingDelegation } from "./delegation";
import { resolveBookingLocation } from "../event-types";
import type { FieldIssue } from "../../shared/field-issues";
import { phoneReading } from "../../shared/phone";
import { hasSupportedInstantPrecision } from "../../shared/instants";
import type { AvailabilityService, SlotExclusion } from "../availability";
import { hostDateForInstant } from "../availability";
import type { EventTypeRecord } from "../event-types";
import type { ProfileRecord } from "../host-profile";
import { createOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { createId, nowIso } from "../../shared/ids";
import { isCanonicalIanaTimeZone } from "../../shared/scheduling";
import type { RuntimeEnvironment } from "../../shared/runtime-env";
import { operatorCreationIdentity, type OperatorCreationPayload } from "./operator-creation-receipts";
import type { BookingsRepository } from "./repository";
import { validateInvitee, type BookingEmail, type BookingRecord, type ValidatedInvitee } from "./types";

export type OperatorBookingCreateResult =
  | { kind: "created" | "replayed"; booking: BookingRecord }
  | { kind: "not_found" | "invalid_timezone" | "calendar_unavailable" | "slot_taken" | "blocked" | "payload_mismatch" | "attempt_erased" | "invalid_duration" | "not_started" }
  | { kind: "invalid_answers"; issues: FieldIssue[] }
  | { kind: "slot_invalid"; exclusions: SlotExclusion[] };
type CreationDependencies = {
  repository: BookingsRepository; availability: AvailabilityService; runtime: RuntimeEnvironment;
  confirmationEmails(input: { profile: ProfileRecord; event: EventTypeRecord; invitee: ValidatedInvitee; startAt: string; endAt: string; inviteeTimezone: string; browserTimezone?: string | null; manageToken: string; bookingId: string; calendarRequired?: boolean }): Promise<BookingEmail[]>;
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

/** Every check a booking meets before its time is claimed. It writes nothing, so a request can be checked before somebody is asked about it. */
export async function planOperatorBooking(dependencies: Pick<CreationDependencies, "repository" | "availability">, input: OperatorCreationPayload, delegation?: BookingDelegation) {
  if (!isIsoInstant(input.startAt) || !hasSupportedInstantPrecision(input.startAt) || !isCanonicalIanaTimeZone(input.inviteeTimezone)) return { kind: "invalid_timezone" as const };
  const now = nowIso();
  if (input.alreadyTookPlace && input.startAt > now) return { kind: "not_started" as const };
  // Notice and horizon are about time to come. A visit that took place met neither, and every other rule still holds.
  const selection = await dependencies.availability.verifyOperatorSelection(input.eventTypeId, input.startAt, { overrideNoticeAndHorizon: input.overrideNoticeAndHorizon || Boolean(input.alreadyTookPlace), belowNotice: input.belowNotice }, new Date(now),undefined, input.durationMinutes);
  if (selection.kind !== "valid") return selection;
  const phone = phoneReading(selection.profile), details = { name: input.name, email: input.email, answers: input.answers };
  const { event, issue } = resolveBookingLocation(selection.event, input, phone);
  if (!event) return { kind: "invalid_answers" as const, issues: [issue, ...validateInvitee(selection.event, details, phone).issues ?? []] };
  if (delegation && (delegation.eventId !== event.id || input.requestId || input.overrideNoticeAndHorizon ||
    event.status !== "published" || event.locationType === "google_meet" || selection.calendarRequired !== false)) return { kind: "calendar_unavailable" as const };
  const { invitee, issues } = validateInvitee(event, details, phone);
  if (!invitee) return { kind: "invalid_answers" as const, issues };
  const limits = await dependencies.repository.limitExclusions(selection.event.id, selection.profile.timezone, selection.slot.startAt, selection.slot.endAt, invitee.email);
  if (limits.length) return { kind: "slot_invalid" as const, exclusions: limits };
  if (await dependencies.repository.isBlocked(invitee.email)) return { kind: "blocked" as const };
  return { kind: "ready" as const, selection, event, invitee };
}

export async function createOperatorBooking(dependencies: CreationDependencies, input: OperatorCreationPayload, delegation?: BookingDelegation): Promise<OperatorBookingCreateResult> {
  const prior = await recoverOperatorBooking(dependencies, input);
  if (prior) return prior;
  const creationIdentity = await operatorCreationIdentity(input, dependencies.runtime.SESSION_SECRET);
  const plan = await planOperatorBooking(dependencies, input, delegation);
  if (plan.kind !== "ready") return await recoverOperatorBooking(dependencies, input) ?? plan;
  const { selection, event, invitee } = plan;
  const browserTimezone = input.requestId ? await dependencies.repository.requestBrowserTimezone(input.requestId) : null;
  const bookingId = createId();
  const occurrenceId = createId();
  const manageTokenId = createId();
  const manageToken = createOpaqueToken();
  const now = nowIso();
  const claim = await dependencies.repository.claimForOperator({
    bookingId,
    creationIdentity, delegation,
    requestId: input.requestId,
    occurrenceId,
    manageTokenId,
    hostName: selection.profile.name,
    manageTokenHash: await hashToken(manageToken, dependencies.runtime.SESSION_SECRET),
    manageTokenExpiresAt: new Date(Date.parse(selection.slot.startAt) + manageTokenLifetimeMs).toISOString(),
    event,
    invitee,
    assignedBecause: input.alreadyTookPlace ? "Written down after it had started: a visit that was not booked beforehand." : input.belowNotice ? belowNoticeNote(selection.event, selection.slot.startAt, now) : undefined,
    attribution: input.attribution,
    selection: { startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone },
    hostTimezone: selection.profile.timezone,
    hostDate: hostDateForInstant(selection.slot.startAt, selection.profile.timezone),
    occupiedStartAt: new Date(Date.parse(selection.slot.startAt) - selection.event.beforeBufferMinutes * 60_000).toISOString(),
    occupiedEndAt: new Date(Date.parse(selection.slot.endAt) + selection.event.afterBufferMinutes * 60_000).toISOString(),
    now,
    calendarPayload: selection.calendarRequired !== false ? { bookingId, occurrenceId, icalUid: `dial-${bookingId}@dial`, eventTitle: selection.event.title, startAt: selection.slot.startAt, endAt: selection.slot.endAt, hostTimezone: selection.profile.timezone, lockedTimezone: selection.event.bookingPolicy?.lockedTimezone, invitee: { name: invitee.name, email: invitee.email }, location: event.locationValue, locationType: event.locationType } : undefined,
    emails: delegation?.silent ? [] : await dependencies.confirmationEmails({ profile: selection.profile, event, invitee, startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone, browserTimezone, manageToken, bookingId, calendarRequired: selection.calendarRequired }),
  }, input.operatorId);
  if (claim !== "claimed") return await recoverOperatorBooking(dependencies, input) ?? { kind: claim };
  const booking = await dependencies.repository.getById(bookingId);
  return booking ? { kind: "created", booking } : await recoverOperatorBooking(dependencies, input) ?? { kind: "slot_taken" };
}

/** The record says so only when the start really was inside the notice, not whenever a call allowed it. */
export function belowNoticeNote(event: EventTypeRecord, startAt: string, now: string) {
  return Date.parse(startAt) - Date.parse(now) < event.minimumNoticeMinutes * 60_000 ? `Booked inside the event's ${event.minimumNoticeMinutes}-minute notice on purpose.` : undefined;
}

function isIsoInstant(value: string) { return Number.isFinite(Date.parse(value)) && value.endsWith("Z"); }
