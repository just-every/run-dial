import type { AppServices } from "../../app/services";
import type { EventTypeRecord } from "../event-types";
import type { BookingLinkInput } from "./types";
import type { OfferAuthority } from "./prospect";
import { offerRevision } from "./prospect";

export const minimumSpacing = (event: EventTypeRecord) =>
  event.durationMinutes + event.beforeBufferMinutes + event.afterBufferMinutes;

export function overlappingTimes(event: EventTypeRecord, offeredStarts: string[]) {
  const starts = offeredStarts.map(Date.parse).sort((a, b) => a - b);
  return starts.some((start, i) => i > 0 && start - starts[i - 1] < minimumSpacing(event) * 60000);
}

export function offeredTimes(eventTypeId: string, offeredStarts: string[], holdHours = 48, expiresAt?: string): BookingLinkInput {
  return { eventTypeId, offeredStarts, kind: "single_use", holdHours,
    expiresAt: expiresAt ?? new Date(Date.now() + 48 * 3600000).toISOString() };
}

/** Operator, REST and signed door all check current availability and take the native hold. */
export async function issueBookingLink(services: AppServices, input: BookingLinkInput, authority?: OfferAuthority) {
  const slots = [];
  for (const start of input.offeredStarts ?? []) {
    const startAt = new Date(start).toISOString();
    const verified = await services.availability.verifyOperatorSelection(input.eventTypeId, startAt, { overrideNoticeAndHorizon: false });
    if (verified.kind !== "valid") return { kind: "slot_taken" as const };
    if (authority && await offerRevision(verified.event, verified.profile) !== authority.revision)
      return { kind: "slot_taken" as const };
    slots.push({ startAt, endAt: verified.slot.endAt,
      occupiedStartAt: new Date(Date.parse(startAt) - verified.event.beforeBufferMinutes * 60000).toISOString(),
      occupiedEndAt: new Date(Date.parse(verified.slot.endAt) + verified.event.afterBufferMinutes * 60000).toISOString() });
  }
  return services.bookingLinks.create(input, input.offeredStarts ? slots : undefined, authority);
}

export function privateLinkUrl(origin: string, handle: string, slug: string, token: string) {
  const url = new URL(`/book/${handle}/${slug}`, origin);
  url.searchParams.set("link", token);
  return url.href;
}
