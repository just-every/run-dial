import { addressTag, domainTag, type Recipient, bindRecipient, creationTag, matchesRecipient, offerRevision, offerToken, offerVerifier, parseVerifier, principalTag,
  type OfferAuthority, type OfferGuard, type OfferPrincipal, type Prospect } from "./prospect";
import type { OfferedSlot } from "./holds";
import { createOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { createId, nowIso } from "../../shared/ids";
import type { EventTypesService } from "../event-types";
import type { SessionRecord } from "../operators";
import type { RecoverOfferInput, BookingLinkInput, BookingLinkRecord, LinkEvent } from "./types";
import { oneOffOverridesSchema } from "./types";
import { BookingLinksRepository } from "./repository";

export class BookingLinksService {
  constructor(private readonly repository: BookingLinksRepository, private readonly events: EventTypesService, private readonly secret: string) {}
  async list() {
    return (await this.repository.list()).map(record => ({ id: record.id, eventTypeId: record.eventTypeId, kind: record.kind, offeredStarts: record.offeredSlotsJson ? (JSON.parse(record.offeredSlotsJson) as OfferedSlot[]).map(slot=>slot.startAt) : undefined, holdUntil: record.holdUntil, expiresAt: record.expiresAt, createdAt: record.createdAt, state: state(record) }));
  }
  async create(input: BookingLinkInput, slots?: OfferedSlot[], authority?: OfferAuthority) {
    input = {...input,expiresAt:new Date(input.expiresAt).toISOString()};
    if (input.expiresAt <= nowIso()) return { kind: "invalid_expiry" as const };
    const event = await this.events.getEventType(input.eventTypeId);
    if (!event || event.status === "disabled" || event.requestOnly) return { kind: "not_found" as const };
    const readiness = await this.events.publishReadiness(applyOverrides(event,input.overrides));
    // One-off dated windows supply availability directly; no recurring event schedule is required.
    const missing = readiness.missing.filter(reason=>reason!=="open_availability" || !input.overrides?.dates.some(date=>date.windows.length));
    if (missing.length) return {kind:"not_ready" as const,missing};
    if (authority && (!slots?.length || await offerRevision(event, authority.host) !== authority.revision))
      return { kind: "not_found" as const };
    const offer = authority && { id: createId(), event, authority,
      operation: await creationTag(this.secret, authority.principal.agent, authority.creationKey) };
    const { token, verifier } = offer ? await offerVerifier(this.secret, offer.id, offer.authority) : await this.ordinaryToken();
    const id = await this.repository.create(input, verifier, slots, offer);
    if (!id) return {kind:"slot_taken" as const};
    return { kind: "created" as const, id, token, slug: event.slug };
  }
  private async ordinaryToken() {
    const token = createOpaqueToken();
    return { token, verifier: await hashToken(token, this.secret) };
  }
  async recipientIs(recipient: Recipient, email: string) {
    return recipient.address === await addressTag(this.secret, email);
  }
  revoke(id: string, guard?: OfferGuard) { return this.repository.revoke(id, guard); }
  bindRecipient(prospect: Prospect) { return bindRecipient(this.secret, prospect); }
  async restrictions(recipient: Recipient): Promise<OfferGuard | undefined> {
    const rules = (await this.repository.restrictions()).results;
    for (const rule of rules) {
      if (rule.kind === "email" ? recipient.address === await addressTag(this.secret, rule.value)
        : recipient.domain === await domainTag(this.secret, rule.value)) return;
    }
    return {
      sql: `(SELECT json_group_array(id) FROM (SELECT id FROM blocked_address_rules UNION ALL
        SELECT requested_at AS id FROM person_erasure_locks ORDER BY id))=?`,
      params: [JSON.stringify(rules.map(rule => rule.id))],
    };
  }
  async accepts(token: string, prospect: Prospect) {
    const link = await this.repository.byToken(await hashToken(token, this.secret));
    return !!link?.tokenHash && matchesRecipient(this.secret, link.tokenHash, prospect);
  }
  async recoverOffer(session: SessionRecord, input: RecoverOfferInput) {
    // Keys are scoped to an agent. Never assume a key is unique across the owner's agents.
    const agents = await this.repository.sponsoredAgents(session.id);
    const operations = await Promise.all(agents.map(async ({ id }) => ({
      agent: id, operation: await creationTag(this.secret, id, input.creationKey),
    })));
    const links = await this.repository.ownerOffers(session, operations, input.eventTypeId);
    const recipient = await this.bindRecipient(input.prospect);
    const matches = links.filter(link => {
      const bound = parseVerifier(link.tokenHash);
      if (!bound || bound.identity !== recipient.identity || bound.revision !== input.revision || !link.offeredSlotsJson) return false;
      const slots = JSON.parse(link.offeredSlotsJson) as OfferedSlot[];
      return slots.length === input.offeredStarts.length && slots.every((slot, i) => slot.startAt === input.offeredStarts[i]);
    });
    if (matches.length !== 1) return;
    const [link] = matches;
    const status = state(link);
    return { id: link.id, eventTypeId: link.eventTypeId, proposedStarts: input.offeredStarts,
      state: status, expiresAt: link.expiresAt, holdUntil: link.holdUntil,
      holdActive: status === "active" && !!link.holdUntil && link.holdUntil > nowIso(),
      consumedAt: link.consumedAt, bookingId: link.consumedBookingId };
  }
  async delegated(principal: OfferPrincipal, target: { id: string } | { creationKey: string }) {
    const link = await this.repository.offer("id" in target ? target :
      { operation: await creationTag(this.secret, principal.agent, target.creationKey) });
    const bound = parseVerifier(link?.tokenHash ?? null);
    if (!link || !bound || bound.grant !== await principalTag(this.secret, principal)) return;
    return { link, bound, state: state(link) };
  }
  async handoff(principal: OfferPrincipal, id: string) {
    const offer = await this.delegated(principal, { id });
    if (offer?.state !== "active") return;
    const token = await offerToken(this.secret, id, offer.bound.grant, offer.bound.salt);
    if (await hashToken(token, this.secret) !== offer.bound.tokenHash) return;
    return token;
  }
  /** Manage authority belongs to the booking, independently of the spent offer link. */
  async resolveForBooking(bookingId:string):Promise<LinkEvent|undefined> {
    const link=await this.repository.byBooking(bookingId);
    if (!link) return undefined;
    const base=await this.events.getEventType(link.eventTypeId);
    return base ? this.effectiveEvent(base,{...link,offeredSlotsJson:null}) : undefined;
  }
  async resolve(slug: string, token?: string): Promise<{ kind: "active" | "used" | "expired"; event: LinkEvent } | undefined> {
    if (!token) {
      const event = await this.events.resolvePublishedEventForPublicRequest(slug);
      return event ? { kind: "active", event } : undefined;
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
    const link = await this.repository.byToken(await hashToken(token, this.secret));
    if (!link || link.revokedAt) return undefined;
    const base = await this.events.getEventType(link.eventTypeId);
    if (!base || base.slug !== slug || base.status === "disabled") return undefined;
    const bound = parseVerifier(link.tokenHash);
    if (bound && !link.consumedAt) {
      const host = await this.repository.offerHost(base.id);
      if (!host || await offerRevision(base, host) !== bound.revision) return undefined;
    }
    const event=this.effectiveEvent(base,link);
    return { kind: link.consumedAt ? "used" : link.expiresAt <= nowIso() ? "expired" : "active", event };
  }
  private effectiveEvent(base:LinkEvent,link:BookingLinkRecord):LinkEvent {
    const overrides = link.overridesJson ? oneOffOverridesSchema.parse(JSON.parse(link.overridesJson)) : undefined;
    const event: LinkEvent = { ...applyOverrides(base,overrides), ...(link.offeredSlotsJson ? {durationOptionsMinutes:[base.durationMinutes]} : {}), status: "published", requestOnly: false, alternativeRequestsEnabled: false,
      bookingLink: { id: link.id,kind:link.kind, offeredStarts: link.offeredSlotsJson ? (JSON.parse(link.offeredSlotsJson) as OfferedSlot[]).map(slot=>slot.startAt) : undefined, expiresAt: link.expiresAt, dates: overrides?.dates },
    };
    return event;
  }
}
function state(record: BookingLinkRecord) { return record.consumedAt ? "used" : record.revokedAt || !record.tokenHash ? "revoked" : record.expiresAt <= nowIso() ? "expired" : "active"; }
function applyOverrides(base:LinkEvent,overrides:BookingLinkInput["overrides"]):LinkEvent {
  return { ...base, ...(overrides ? { durationMinutes: overrides.durationMinutes, durationOptionsMinutes: [overrides.durationMinutes], locationType: overrides.locationType, locationLabel: overrides.locationLabel, locationValue: overrides.locationValue, locations: undefined, availability: [], bookingHorizonMode: "indefinite" as const } : {}) };
}
