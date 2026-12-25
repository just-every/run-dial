import type { AvailabilityResult, AvailabilityService } from "../availability";
import type { BookingsService } from "../bookings";
import { offeredLocations, toPublicEventType, type EventTypeRecord, type EventTypesService } from "../event-types";
import { toPublicProfile, type HostProfileService, type ProfileRecord } from "../host-profile";
import { isPaid, type PaymentsService } from "../payments";
import type { SharedPageRecord, SharedPagesRepository } from "./repository";

export type Member = { event: EventTypeRecord; profile: ProfileRecord; /** Why this person is not offered on the page now. */ issues: string[] };
export type SharedPage = SharedPageRecord & { members: Member[] };
type Selection = Parameters<BookingsService["getPublicSelection"]>[0];
type Confirmation = Parameters<BookingsService["confirmPublic"]>[0];

const notFree = ["slot_taken", "slot_invalid", "calendar_unavailable"];
/** What the page shows once for everybody, so it has to be the same whoever takes the booking. */
const shown = (event: EventTypeRecord) => ({
  different_durations: [event.durationMinutes, event.durationOptionsMinutes],
  different_questions: event.questions.map(({ key, kind, label, required, options }) => [key, kind, label, required, options]),
  different_policy: event.bookingPolicy ?? null,
});

/** One page over several people: it offers a time when one of them is free, and gives the booking to exactly one. */
export class SharedPagesService {
  constructor(readonly pages: SharedPagesRepository, private readonly eventTypes: EventTypesService, private readonly profiles: HostProfileService,
    private readonly availability: AvailabilityService, private readonly bookings: BookingsService, private readonly payments: PaymentsService) {}

  async find(handle: string, slug: string): Promise<SharedPage | undefined> {
    const page = await this.pages.find(handle, slug);
    return page && { ...page, members: await this.members(page.eventTypeIds) };
  }

  /** The pages a visitor can book on now. One that would open only events the business keeps off its own pages is not named. */
  async open(): Promise<SharedPage[]> {
    const pages = await Promise.all((await this.pages.list()).map(async page => ({ ...page, members: await this.members(page.eventTypeIds) })));
    return pages.filter(page => open(page).some(({ event }) => event.listed));
  }

  /** Read live, so an event changed after the page was made drops out instead of taking a booking it cannot hold. */
  async members(eventTypeIds: string[]): Promise<Member[]> {
    const found = (await Promise.all(eventTypeIds.map(async id => {
      const event = await this.eventTypes.getEventType(id), profile = event && await this.profiles.getProfile(event);
      return event && profile ? { event, profile, issues: await this.unsupported(event) } : undefined;
    }))).filter(member => member !== undefined);
    const lead = found.find(member => !member.issues.length) ?? found[0];
    return found.map(member => ({ ...member, issues: [...member.issues, ...Object.entries(shown(member.event))
      .filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(shown(lead.event)[key as keyof ReturnType<typeof shown>])).map(([key]) => key)] }));
  }

  private async unsupported(event: EventTypeRecord) {
    const [approval, price, guests] = await Promise.all([this.bookings.approvalSettings(event.id), this.payments.eventPrice(event.id), this.bookings.guestSettings(event.id)]);
    const locations = offeredLocations(event);
    return Object.entries({
      not_published: event.status !== "published" || Boolean(event.requestOnly), needs_approval: Boolean(approval?.required),paid: isPaid(price), group_seats: event.groupCapacity != null, invites_guests: Boolean(guests?.guestLimit),
      asks_location: locations.length !== 1 || ["invitee_phone", "ask_invitee"].includes(locations[0].type),
    }).filter(([, wrong]) => wrong).map(([issue]) => issue);
  }

  /** The page speaks for the business. Nobody is named until the booking has its person. */
  face(page: SharedPage) {
    const lead = open(page)[0];
    return lead && {
      profile: { ...toPublicProfile(lead.profile), avatarKey: undefined, handle: page.handle, name: page.name, title: page.title, biography: page.description, focusAreas: [], socialProof: [] },
      eventType: { ...toPublicEventType(lead.event), slug: page.slug, title: page.title, description: page.description, alternativeRequestsEnabled: false },
    };
  }

  async week(page: SharedPage, week?: string, inviteeTimezone?: string, durationMinutes?: number): Promise<Awaited<ReturnType<AvailabilityService["listPublicWeek"]>>> {
    const now = new Date(), weeks = await Promise.all(open(page).map(({ profile, event }) => this.availability.listPublicWeek(profile.handle, event.slug, week, inviteeTimezone, now, durationMinutes)));
    const read = weeks.filter((result): result is Extract<AvailabilityResult, { state: "available" }> => Boolean(result && "state" in result && result.state === "available"));
    if (!read.length) return weeks[0];
    const once = <T extends { startAt: string }>(slots: T[]) => [...new Map(slots.map(slot => [slot.startAt, slot])).values()];
    return { ...read[0], calendarRequired: read.some(result => result.calendarRequired),
      slots: once(read.flatMap(result => result.slots)).sort((a, b) => a.startAt.localeCompare(b.startAt)),
      recommendations: once(read.flatMap(result => result.recommendations)).slice(0, 5), rankedSlots: once(read.flatMap(result => result.rankedSlots)) };
  }

  async select(page: SharedPage, startAt: string, inviteeTimezone: string, durationMinutes?: number) {
    let result: Awaited<ReturnType<BookingsService["issuePublicSelection"]>> = { kind: "not_found" };
    for (const { profile, event } of (await this.ranked(page)).map(({ member }) => member)) {
      result = await this.bookings.issuePublicSelection(profile.handle, event.slug, startAt, inviteeTimezone, durationMinutes);
      if (!notFree.includes(result.kind)) return result;
    }
    return result;
  }

  async selection(page: SharedPage, input: Selection) {
    const holder = await this.holder(page, input.nonce), face = this.face(page);
    if (!holder || !face) return { kind: "not_found" as const };
    const result = await this.bookings.getPublicSelection({ ...input, ...at(holder.member) });
    // The page names nobody yet, so the time stands in the page's zone, also when the person free then works in another.
    return result.kind === "found" ? { ...result, selection: { ...result.selection, selection: { ...result.selection.selection, hostTimezone: face.profile.timezone }, event: { ...result.selection.event, ...pick(face.eventType) }, host: face.profile } } : result;
  }

  /** Ask each person in turn, fewest bookings first. The ordinary claim decides, so nobody is ever given one time twice. */
  async confirm(page: SharedPage, input: Confirmation): ReturnType<BookingsService["confirmPublic"]> {
    const holder = await this.holder(page, input.nonce);
    if (!holder) return { kind: "invalid_nonce" };
    if (holder.consumed) return this.bookings.confirmPublic({ ...input, ...at(holder.member) });
    const ranked = await this.ranked(page), busy: string[] = [];
    let result: Awaited<ReturnType<BookingsService["confirmPublic"]>> = { kind: "slot_invalid" };
    for (const { member } of ranked) {
      // Another submission of this same selection got there first: give its answer.
      if (!await this.bookings.moveSelection(input.nonce, member.event.id)) return this.confirm(page, input);
      const count = ranked.map(({ member, ahead }) => `${member.profile.name} ${ahead}`).join(", ");
      result = await this.bookings.confirmPublic({ ...input, ...at(member),
        assignedBecause: `${page.title}: ${member.profile.name} has the fewest bookings ahead of those free at this time (${count}${busy.length ? `; not free: ${busy.join(", ")}` : ""}).` });
      if (!notFree.includes(result.kind)) return result;
      busy.push(member.profile.name);
    }
    return result;
  }

  /** The receipt at one person's page, or at a shared page the receipt of whoever got the booking. */
  async receipt(handle: string, slug: string, token: string) {
    const page = await this.find(handle, slug);
    if (!page) return this.bookings.getPublicConfirmation({ handle, slug, token });
    for (const member of page.members) {
      const result = await this.bookings.getPublicConfirmation({ ...at(member), token });
      if (result.kind !== "not_found") return result;
    }
    return { kind: "not_found" as const };
  }

  private async holder(page: SharedPage, nonce: string) {
    const held = await this.bookings.selectionHolder(nonce), member = page.members.find(({ event }) => event.id === held?.eventTypeId);
    return held && member ? { member, consumed: held.consumed } : undefined;
  }

  private async ranked(page: SharedPage) {
    const members = open(page), ahead = await this.pages.bookingsAhead(members.map(({ event }) => event.id));
    return members.map(member => ({ member, ahead: ahead.get(member.event.id) ?? 0 })).sort((a, b) => a.ahead - b.ahead);
  }
}

const open = (page: SharedPage) => page.members.filter(member => !member.issues.length);
const at = ({ profile, event }: Member) => ({ handle: profile.handle, slug: event.slug });
const pick = ({ slug, title, description, alternativeRequestsEnabled }: ReturnType<typeof toPublicEventType>) => ({ slug, title, description, alternativeRequestsEnabled });
