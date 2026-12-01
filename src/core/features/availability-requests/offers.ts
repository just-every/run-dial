import type { AvailabilityService, RequestSlot } from "../availability";
import { requestOfferHoldHours as holdHours, type BookingLinksService } from "../booking-links";
import type { EventTypesService } from "../event-types";
import { requestOfferMail } from "../delivery/mail";
import { operatorTimeRange } from "../../shared/operator-format";
import type { AvailabilityRequestsRepository } from "./repository";
import type { RequestProfileReader } from "./service";

export type ApprovedRequestTime = Pick<RequestSlot, "startAt" | "endAt" | "outsidePublishedHours">;

export class AvailabilityRequestOffers {
  constructor(
    private readonly requests: AvailabilityRequestsRepository,
    private readonly profiles: RequestProfileReader,
    private readonly events: EventTypesService,
    private readonly availability: AvailabilityService,
    private readonly links: BookingLinksService,
    private readonly origin: string,
  ) {}

  async review(id: string) {
    const context = await this.open(id);
    if (context.kind === "active") return { kind: "review" as const, slots: [], holdHours, activeUntil: context.activeUntil };
    if (context.kind !== "open") return context;
    const { request, event, profile } = context;
    const result = await this.availability.findRequestSlots(event, profile.timezone, request.windows, request.inviteeTimezone, request.inviteeEmail);
    if (result.kind !== "available") return result;
    return {
      kind: "review" as const, holdHours, activeUntil: null,
      slots: result.slots.map(slot => ({
        startAt: slot.startAt, endAt: slot.endAt, outsidePublishedHours: slot.outsidePublishedHours,
        hostLabel: operatorTimeRange(slot.startAt, slot.endAt, profile.timezone),
        inviteeLabel: operatorTimeRange(slot.startAt, slot.endAt, request.inviteeTimezone),
      })),
    };
  }

  async send(id: string, approved: ApprovedRequestTime[]) {
    const context = await this.open(id);
    if (context.kind !== "open") return context;
    const { request, event, profile } = context;
    const starts = new Set(approved.map(slot => slot.startAt));
    const result = await this.availability.findRequestSlots(event, profile.timezone, request.windows, request.inviteeTimezone, request.inviteeEmail, starts);
    if (result.kind !== "available") return result;
    if (result.slots.length !== approved.length || result.slots.some(slot => !approved.some(time =>
      time.startAt === slot.startAt && time.endAt === slot.endAt && time.outsidePublishedHours === slot.outsidePublishedHours,
    ))) return { kind: "slot_unavailable" as const };

    const expiresAt = new Date(Date.now() + holdHours * 3_600_000).toISOString();
    const slots = result.slots.map(({ startAt, endAt }) => ({
      startAt, endAt,
      occupiedStartAt: new Date(Date.parse(startAt) - event.beforeBufferMinutes * 60_000).toISOString(),
      occupiedEndAt: new Date(Date.parse(endAt) + event.afterBufferMinutes * 60_000).toISOString(),
    }));
    const created = await this.links.createRequestOffer(
      { eventTypeId: event.id, expiresAt }, slots, profile.handle, this.origin,
      { requestId: id, inviteeEmail: request.inviteeEmail, eventRevision: event.updatedAt,
        hostTimezone: profile.timezone, hostDates: result.slots.map(slot => slot.hostDate) },
      url => requestOfferMail({
        eventTitle: event.title, hostName: profile.name, timezone: request.inviteeTimezone, expiresAt, url,
        times: slots.map(slot => operatorTimeRange(slot.startAt, slot.endAt, request.inviteeTimezone)),
      }),
    );
    if (created.kind === "created") return { kind: "sent" as const, expiresAt };
    if (created.kind === "not_ready") return created;
    return { kind: "slot_unavailable" as const };
  }

  private async open(id: string) {
    const [request, status, profile] = await Promise.all([this.requests.get(id), this.links.requestOfferStatus(id), this.profiles.getProfile()]);
    if (!request) return { kind: "not_found" as const };
    if (request.state !== "submitted") return { kind: "resolved" as const };
    if (!profile || !status?.supported) return { kind: "unsupported" as const };
    if (status.activeUntil) return { kind: "active" as const, activeUntil: status.activeUntil };
    const event = await this.events.getEventType(request.eventTypeId);
    return event ? { kind: "open" as const, request, event, profile } : { kind: "unsupported" as const };
  }
}
