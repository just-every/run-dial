import { createId, nowIso } from "../../shared/ids";
import type { ClickIds } from "../analytics";
import type { AvailabilityService } from "../availability";
import type { BookingPreferences } from "../locales/client";
import type { LinkEvent } from "../booking-links";
import type { ProfileRecord } from "../host-profile";
import { bookingRedirect, type BookingAttribution } from "./link-context";
import type { BookingsRepository } from "./repository";
import type { BookingConfirmationResult } from "./service";
import type { BookingEmail, BookingRecord, BookingSelection, ValidatedInvitee } from "./types";

type Input = {
  event: LinkEvent;
  invitee: ValidatedInvitee;
  selection: BookingSelection;
  nonceId: string;
  nonceHash: string;
  payloadHash: string;
  manageTokenId: string;
  manageTokenHash: string;
  manageTokenExpiresAt: string;
  attribution: BookingAttribution;
  clickIds: ClickIds;
  embedded?: boolean;
  preferences: BookingPreferences;
};

export async function confirmRoundRobin(
  repository: BookingsRepository, availability: AvailabilityService, input: Input,
  mail: (profile: ProfileRecord, bookingId: string, occurrenceId: string) => Promise<BookingEmail[]>,
  receipt: (record: BookingRecord, profile: ProfileRecord) => Promise<BookingConfirmationResult>,
): Promise<BookingConfirmationResult> {
  const { event, invitee, selection, attribution } = input;
  const bookingId = createId(), occurrenceId = createId();
  // Re-evaluate distribution after a competing claim. The database compares the
  // pool's sequence and selected host's hours in the same batch as the insert.
  const attempts = Math.max(8, (event.roundRobin?.hosts.length ?? 0) + 1);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const match = await availability.verifyPoolSelection(event, selection.startAt, new Date(), invitee.email);
    if (!match || match.slot.endAt !== selection.endAt) return { kind: "slot_taken" };
    const { profile, assignment, slot } = match;
    const result = await repository.claim({
      ...input, bookingId, occurrenceId, event: match.event, poolAssignment: assignment,
      hostTimezone: profile.timezone, hostDate: slot.hostDate,
      occupiedStartAt: new Date(Date.parse(slot.startAt) - event.beforeBufferMinutes * 60_000).toISOString(),
      occupiedEndAt: new Date(Date.parse(slot.endAt) + event.afterBufferMinutes * 60_000).toISOString(),
      now: nowIso(), calendarPayload: undefined,
      postBookingRedirectUrl: bookingRedirect({ event, selection, invitee, hostName: profile.name, bookingId, attribution }),
      emails: await mail(profile, bookingId, occurrenceId),
    });
    if (result === "blocked") return { kind: "blocked" };
    if (result === "claimed") {
      const saved = await repository.getById(bookingId);
      if (!saved) throw new Error("Round-robin booking was not persisted");
      return receipt(saved, profile);
    }
    if ((await repository.getNonce(input.nonceHash))?.consumedAt) break;
  }
  return { kind: "slot_taken" };
}
