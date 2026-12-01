import type { RecurringConfirmationInput, SeriesCancellationScope, WeeklyPreviewResult } from "../recurring-bookings";
import { confirmWeeklySeries } from "./weekly-confirmation";
import { hashConfirmationPayload } from "./confirmation-payload";
import { GroupWaitlists } from "../group-events";
import { confirmRoundRobin } from "./round-robin-confirmation";
import { sameSchedulingHost } from "../../shared/scheduling-host";
import { invitationActionDescription } from "../../shared/correspondence";
import { invitationActionUrls, readInvitationAction, type InvitationAction } from "./invitation-capability";
import { spanishConfirmation, type EventConfirmationLanguages } from "../locales";
import { defaultBookingPreferences, type BookingPreferences } from "../locales/client";
import { clickIdsSchema, type ClickIds } from "../analytics";
import { ApprovalService } from "./approval-service";
import type { ApprovalSettings } from "./approvals";
import { guestNotice, normalizedGuests } from "./guests";
import type { BookingLinksService } from "../booking-links";
import type { PollBookingSource } from "./poll-claim";
import { resolveBookingLocation } from "../event-types";
import { suppressesMail } from "../../platform/mail/development";
import type { RescheduleRequestInput } from "./reschedule-requests";
import { requestEmail } from "./reschedule-request-mail";
import type { RoutingRepository } from "../routing";
import { bookingRedirect, cleanAttribution, type BookingAttribution } from "./link-context";
import { resolveEventDuration } from "../../shared/event-duration";
import { intervalDuration } from "./duration";
import { createOperatorBooking, recoverOperatorBooking, type OperatorBookingCreateResult } from "./operator-creation";
import type { OperatorCreationPayload } from "./operator-creation-receipts";
export type { OperatorBookingCreateResult } from "./operator-creation";
import type { AvailabilityService } from "../availability";
import { toPublicEventType, type EventTypeRecord, type EventTypesService } from "../event-types";
import { toPublicProfile, type HostProfileService, type ProfileRecord } from "../host-profile";
import { createOpaqueToken, deriveOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { createId, nowIso } from "../../shared/ids";
import { isCanonicalIanaTimeZone } from "../../shared/scheduling";
import type { RuntimeEnvironment } from "../../shared/runtime-env";
import { hostDateForInstant } from "../availability";
import { BookingsRepository } from "./repository";
import { reconcileCalendarChange, type CalendarReconciliationChange } from "./calendar-reconciliation";
import { ManageCapabilityService } from "./manage-capability";
import type { BookingClaim, BookingConfirmation, BookingEmail, BookingNonce, BookingRecord } from "./types";
import { validateInvitee } from "./types";
import { bookingIcs, initialBookingIcs } from "./calendar-file";
import { reconcileDeletionProbe, type DeletionReconciliationDependencies } from "./deletion-reconciliation";
import { bookingCancellationMail, bookingChangeHtml, bookingConfirmationMail, formatTimeRange } from "../delivery/mail";
import { type BillingAddress, type CancellationPlan, type HostCancellation, type PaymentsService, type Quote } from "../payments";
import { balanceTaxCents, cardConsentVersion, dueNowTaxCents } from "../../shared/payment-terms";
import { beginPaidConfirmation, paidReplay, type PaymentStep } from "./paid-confirmation";
import { cancellationNotes, paymentSummary, selectionPayment, type PaymentMailFacts } from "./money-presentation";

const nonceLifetimeMs = 30 * 60 * 1000;
const manageTokenLifetimeMs = 90 * 24 * 60 * 60 * 1000;
/** Money statements of a cancellation commit only with the cancellation that won at `now`. */
const cancelledAt = (bookingId: string, now: string) => ({ sql: "EXISTS (SELECT 1 FROM bookings WHERE id = ? AND state = 'cancelled' AND cancelled_at = ?)", params: [bookingId, now] });

export type BookingSelectionResult =
  | { kind: "issued"; nonce: BookingNonce }
  | { kind: "not_found" | "slot_invalid" | "calendar_unavailable" | "invalid_timezone" | "invalid_duration" | "waitlist_expired" }
  | { kind: "policy_blocked"; reason?: string }
  | { kind: "payments_unavailable"; reason: string };
export type BookingConfirmationResult =
  | {kind:"entitlement_refused";reason:string;balance:number;expiresAt?:string}
  | { kind: "approval_required"; approval: { url:string; expiresAt:string } }
  | { kind: "created"; booking: BookingConfirmation }
  | { kind: "replayed"; booking: BookingConfirmation }
  | { kind: "invalid_nonce" | "expired_nonce" | "invalid_routing_handoff" | "slot_invalid" | "calendar_unavailable" | "invalid_answers" | "payload_mismatch" | "slot_taken" | "blocked" | "invalid_duration" | "card_consent_required" | "billing_address_required" | "payment_terms_changed" }
  | { kind: "tax_changed"; taxCents: number }
  | { kind: "payment_required"; payment: PaymentStep }
  | { kind: "payments_unavailable"; reason: string };
export type PublicSelectionLookupResult =
  | {
    kind: "found";
    selection: {
      nonce: string;
      guestLimit: number;
      weeklySeriesAvailable?: true;
      approval?: {windowHours:number;allowedPaymentMethods:["card","link"];paymentMethodReason:"approval_requires_card_or_link"};
      expiresAt: string;
      selection: { startAt: string; endAt: string; hostTimezone: string; inviteeTimezone: string };
      event: ReturnType<typeof toPublicEventType>;
      host: ReturnType<typeof toPublicProfile>;
      payment?: ReturnType<typeof selectionPayment>;
    };
  }
  | { kind: "not_found" | "expired" };

type InviteeReschedule = { token: string; nonce: string; startAt: string; inviteeTimezone: string; reason?: string; durationMinutes?: number };

export class BookingsService {
  private readonly approvals:ApprovalService;
  readonly waitlists: GroupWaitlists;
  constructor(
    private readonly repository: BookingsRepository,
    private readonly availability: AvailabilityService,
    private readonly profiles: HostProfileService,
    private readonly eventTypes: EventTypesService,
    private readonly runtime: RuntimeEnvironment,
    private readonly deletions: Pick<DeletionReconciliationDependencies, "inspect" | "probes">,
    private readonly confirmationLanguages: EventConfirmationLanguages,
    private readonly bookingLinks?: BookingLinksService,
    private readonly payments?: PaymentsService,
    private readonly routing?: RoutingRepository,
  ) {
    this.waitlists = new GroupWaitlists(repository.waitlists, availability, profiles, eventTypes, runtime.SESSION_SECRET);
    this.approvals=new ApprovalService({repository,availability,profiles,eventTypes,runtime,payments,confirmationEmails:input=>this.confirmationEmails(input),toConfirmation:(booking,profile,token)=>this.toConfirmation(booking,profile,token)}); }

  async approvalSettings(eventId:string){return this.approvals.settings(eventId);}
  async saveApprovalSettings(eventId:string,input:ApprovalSettings){return this.approvals.saveSettings(eventId,input);}
  async pendingApprovals(){return this.approvals.pending();}
  async dueApprovals(){return this.approvals.due();}
  async expireApproval(id:string){return this.approvals.expire(id);}
  async decideApproval(id:string,operatorId:string,decision:"approve"|"decline",reason?:string){return this.approvals.decide(id,operatorId,decision,reason);}
  async cancelApproval(id:string,operatorId:string,reason?:string){return this.approvals.decide(id,operatorId,"decline",reason?.trim() || "The host cancelled this request.");}

  async guestSettings(eventId: string) { return await this.eventTypes.getEventType(eventId) ? { guestLimit: await this.repository.guests.limit(eventId) } : undefined; }
  async saveGuestSettings(eventId: string, guestLimit: number) { return this.repository.guests.saveLimit(eventId,guestLimit); }
  async replaceGuests(token: string, candidate: string[]) {
    const access=await this.repository.findManageToken(await hashToken(token,this.runtime.SESSION_SECRET),nowIso());
    if(!access || access.status!=="active")return {kind:"not_found" as const};
    if(access.booking.state==="cancelled" || Date.parse(access.booking.occurrence.startAt)<=Date.now())return {kind:"closed" as const};
    const guests=normalizedGuests(candidate,access.booking.inviteeEmail,await this.repository.guests.bookingLimit(access.booking.id));
    const event = access.booking.eventTypeId ? await this.eventTypes.getEventType(access.booking.eventTypeId) : undefined;
    if(!guests || (event?.groupCapacity != null && guests.length > 0))return {kind:"invalid" as const};
    await this.repository.guests.replace(access.booking,guests);
    return this.getManageBooking(token);
  }

  async issuePublicSelection(handle: string, slug: string, startAt: string, inviteeTimezone: string, durationMinutes?: number, link?: string, waitlistOffer?: string, routingConversion?: string): Promise<BookingSelectionResult> {
    if (!isCanonicalIanaTimeZone(inviteeTimezone) || !isIsoInstant(startAt)) return { kind: "invalid_timezone" };
    if (waitlistOffer && link) return { kind: "not_found" };
    const waitlist = waitlistOffer ? await this.waitlists.resolve(handle, slug, waitlistOffer) : undefined;
    if (waitlist?.kind === "expired") return { kind: "waitlist_expired" };
    if (waitlist?.kind === "not_found" || waitlist?.entry && waitlist.entry.startAt !== startAt) return { kind: "not_found" };
    const verified = await this.availability.verifyPublicSelection(handle, slug, startAt, new Date(), undefined, durationMinutes, undefined, link, waitlist?.entry?.startAt);
    if (waitlist?.entry && verified.kind === "valid" && (verified.event.id !== waitlist.entry.eventId || verified.slot.endAt !== waitlist.entry.endAt)) return { kind: "not_found" };
    if (verified.kind !== "valid") return verified;
    const quote = await this.payments?.quote(verified.event.id, intervalDuration(verified.slot.startAt, verified.slot.endAt) ?? 0);
    if (quote?.kind === "unavailable") return { kind: "payments_unavailable", reason: quote.reason };
    const rawNonce = createOpaqueToken();
    const now = nowIso();
    const routing = routingConversion && !waitlist && !verified.event.bookingLink
      ? { conversionHash: await hashToken(routingConversion, this.runtime.SESSION_SECRET), hostId: verified.profile.id }
      : undefined;
    const expiresAt = new Date(Math.min(Date.now() + nonceLifetimeMs, waitlist?.entry ? Date.parse(waitlist.entry.expiresAt) : Infinity)).toISOString();
    const nonceId = await this.repository.createNonce({
      nonceHash: await hashToken(rawNonce, this.runtime.SESSION_SECRET),
      purpose: "confirm",
      linkId: verified.event.bookingLink?.id,
      waitlistEntryId: waitlist?.entry?.id,
      routing,
      eventTypeId: verified.event.id,
      selection: { startAt: verified.slot.startAt, endAt: verified.slot.endAt, inviteeTimezone },
      expiresAt,
      now,
    });
    if (!nonceId) return { kind: "waitlist_expired" };
    return { kind: "issued", nonce: { nonce: rawNonce, expiresAt, selection: { startAt: verified.slot.startAt, endAt: verified.slot.endAt, inviteeTimezone } } };
  }

  async getPublicSelection(input: { handle: string; slug: string; nonce: string; startAt: string; inviteeTimezone: string; link?: string }): Promise<PublicSelectionLookupResult> {
    if (!isIsoInstant(input.startAt) || !isCanonicalIanaTimeZone(input.inviteeTimezone)) return { kind: "not_found" };
    const nonce = await this.repository.getNonce(await hashToken(input.nonce, this.runtime.SESSION_SECRET));
    if (!nonce || nonce.purpose !== "confirm") return { kind: "not_found" };
    if (nonce.consumedAt || nonce.expiresAt <= nowIso() || nonce.waitlistEntryId && !await this.repository.waitlists.activeOffer(nonce.waitlistEntryId)) return { kind: "expired" };
    if (nonce.selectionStartAt !== input.startAt || nonce.inviteeTimezone !== input.inviteeTimezone) return { kind: "not_found" };
    const profile = await this.profiles.getPublicProfile(input.handle);
    if (!profile) return { kind: "not_found" };
    const event = this.bookingLinks
      ? await this.bookingLinks.resolve(input.slug, input.link, profile)
      : await this.eventTypes.getEventType(nonce.eventTypeId).then(event => event && sameSchedulingHost(profile, event) ? { kind: "active" as const, event } : undefined);
    if (profile && event?.kind === "expired" && "bookingLink" in event.event && event.event.bookingLink?.kind === "single_use" && event.event.id === nonce.eventTypeId && event.event.bookingLink.id === nonce.linkId) return {kind:"expired"};
    if (!profile || !event || event.kind !== "active" || event.event.status !== "published" || event.event.slug !== input.slug || event.event.id !== nonce.eventTypeId || ("bookingLink" in event.event ? event.event.bookingLink?.id ?? null : null) !== nonce.linkId) return { kind: "not_found" };
    const selectedDuration = intervalDuration(nonce.selectionStartAt, nonce.selectionEndAt);
    if (selectedDuration === undefined) return { kind: "not_found" };
    const payment = this.payments ? selectionPayment(await this.payments.eventPrice(event.event.id), await this.payments.eventTerms(event.event.id), selectedDuration, nonce.selectionStartAt, (await this.payments.settings()).taxEnabled) : undefined;
    return {
      kind: "found",
      selection: {
        nonce: input.nonce,
        ...(!input.link && await this.repository.supportsWeeklySeries(event.event) ? { weeklySeriesAvailable: true as const } : {}),
        guestLimit: await this.repository.guests.limit(event.event.id),
        ...((await this.repository.approvals.settings(event.event.id)).required ? {approval:{windowHours:(await this.repository.approvals.settings(event.event.id)).windowHours,allowedPaymentMethods:["card","link"] as ["card","link"],paymentMethodReason:"approval_requires_card_or_link" as const}} : {}),
        expiresAt: nonce.expiresAt,
        selection: { startAt: nonce.selectionStartAt, endAt: nonce.selectionEndAt, hostTimezone: profile.timezone, inviteeTimezone: nonce.inviteeTimezone },
        event: toPublicEventType({ ...event.event, durationMinutes: selectedDuration }),
        host: toPublicProfile(profile),
        ...(payment ? { payment } : {}),
      },
    };
  }

  async confirmPublic(input: { preferences?: BookingPreferences; clickIds?: ClickIds; embedded?: boolean; redemption?:{code?:string}; handle: string; slug: string; nonce: string; startAt: string; inviteeTimezone: string; name: string; email: string; answers: unknown; guests?: string[]; durationMinutes?: number; attribution?: BookingAttribution; link?: string; routeToken?: string; locationId?: string; locationInput?: string; cardConsent?: { accepted: boolean; version: string }; billingAddress?: BillingAddress; shownTaxCents?: number; shownPriceCents?:number; shownPaymentCents?:number }): Promise<BookingConfirmationResult> {
    if (!isIsoInstant(input.startAt) || !isCanonicalIanaTimeZone(input.inviteeTimezone)) return { kind: "invalid_answers" };
    const nonceHash = await hashToken(input.nonce, this.runtime.SESSION_SECRET);
    const nonce = await this.repository.getNonce(nonceHash);
    const now = nowIso();
    if (!nonce) return { kind: "invalid_nonce" };
    if (nonce.expiresAt <= now && !nonce.consumedAt) return { kind: "expired_nonce" };
    const attribution = cleanAttribution(input.attribution);
    const clicks = clickIdsSchema.safeParse(input.clickIds ?? {});
    if (!clicks.success) return { kind: "invalid_answers" };
    const clickIds = clicks.data;
    const payloadHash = await hashConfirmationPayload({ ...(input.routeToken ? { routeToken: input.routeToken } : {}), ...(input.preferences ? { preferences: input.preferences } : {}), ...(Object.keys(clickIds).length ? {clickIds} : {}), ...(input.embedded ? {embedded:true} : {}), ...(input.redemption?{redemption:input.redemption}:{}), ...(input.shownPriceCents===undefined?{}:{shownPriceCents:input.shownPriceCents}), ...(input.shownPaymentCents===undefined?{}:{shownPaymentCents:input.shownPaymentCents}), ...(input.guests === undefined ? {} : { guests: input.guests }), startAt: input.startAt, inviteeTimezone: input.inviteeTimezone, name: input.name.trim(), email: input.email.trim().toLowerCase(), answers: input.answers, ...(Object.keys(attribution).length ? { attribution } : {}), ...(input.durationMinutes === undefined ? {} : { durationMinutes: input.durationMinutes }), ...(input.locationId === undefined ? {} : { locationId: input.locationId }), ...(input.locationInput === undefined ? {} : { locationInput: input.locationInput }), ...(input.cardConsent === undefined ? {} : { cardConsent: input.cardConsent }), ...(input.billingAddress === undefined ? {} : { billingAddress: input.billingAddress, shownTaxCents: input.shownTaxCents }) });
    const profile = await this.profiles.getPublicProfile(input.handle);
    if (!profile) return { kind: "invalid_nonce" };
    const offer = this.bookingLinks ? await this.bookingLinks.resolve(input.slug, input.link, profile) : undefined;
    const originalEvent = offer?.event ?? (!input.link ? await this.eventTypes.getEventType(nonce.eventTypeId) : undefined);
    if (!originalEvent || !sameSchedulingHost(profile, originalEvent) || originalEvent.id !== nonce.eventTypeId || originalEvent.slug !== input.slug || (offer?.event.bookingLink?.id ?? null) !== nonce.linkId) return { kind: "invalid_nonce" };
    if (nonce.consumedAt) {
      if (nonce.payloadHash !== payloadHash) return { kind: "payload_mismatch" };
      const booking = await this.repository.getByConsumedNonce(nonce);
      if (!booking) { const approval=await this.repository.approvals.forNonce(nonce.id); if(approval)return {kind:"approval_required",approval:{url:new URL(`/manage/${await this.approvals.token(input.nonce)}`,this.runtime.APP_URL).toString(),expiresAt:approval.expiresAt}}; }
      if (!booking) return (this.payments ? await paidReplay(this.payments, this.runtime, nonce.id, input.nonce, input.handle, input.slug) : undefined) ?? { kind: "invalid_nonce" };
      return { kind: "replayed", booking: await this.toInitialConfirmation(booking, await this.profiles.getForHost(booking) ?? profile, await this.replayManageToken(nonce.id, input.nonce)) };
    }
    if (nonce.purpose !== "confirm" || nonce.selectionStartAt !== input.startAt || nonce.inviteeTimezone !== input.inviteeTimezone) return { kind: "invalid_nonce" };
    if (offer && offer.kind !== "active") return {kind:"expired_nonce"};
    const event = resolveBookingLocation(originalEvent, input);
    if (!event) return {kind:"invalid_answers"};
    if (event.status !== "published") return { kind: "slot_invalid" };
    const route = input.routeToken && await this.routing?.bookingHandoff(await hashToken(input.routeToken, this.runtime.SESSION_SECRET), event.id, profile.id, now);
    if (input.routeToken && !route) return { kind: "invalid_routing_handoff" };
    const selectedDuration = intervalDuration(nonce.selectionStartAt, nonce.selectionEndAt);
    if (selectedDuration === undefined) return { kind: "invalid_nonce" };
    const requestedDuration = input.durationMinutes ?? selectedDuration;
    if (resolveEventDuration(event, requestedDuration) === undefined) return { kind: "invalid_duration" };
    if (requestedDuration !== selectedDuration) return { kind: "invalid_nonce" };
    const invitee = validateInvitee(event, { name: input.name, email: input.email, answers: input.answers });
    if (!invitee || (offer?.inviteeEmail && offer.inviteeEmail !== invitee.email)) return { kind: "invalid_answers" };
    const waitlist = nonce.waitlistEntryId ? await this.repository.waitlists.activeOffer(nonce.waitlistEntryId) : undefined;
    if (nonce.waitlistEntryId && !waitlist) return await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce) ?? { kind: "expired_nonce" };
    if (waitlist && waitlist.email !== invitee.email) return { kind: "invalid_answers" };
    const guests = normalizedGuests(input.guests, invitee.email, await this.repository.guests.limit(event.id));
    if (!guests || (event.groupCapacity != null && guests.length > 0)) return { kind: "invalid_answers" };
    invitee.guests = guests;
    if (await this.repository.isBlocked(invitee.email)) return await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce) ?? { kind: "blocked" };
    const preferences = input.preferences ?? { ...defaultBookingPreferences, language: event.confirmationLanguage };
    if (event.roundRobin) {
      if (input.redemption) return { kind: "entitlement_refused", reason: "credit_payment_terms_unsupported", balance: 0 };
      const manageToken = await this.managedTokenFromNonce(input.nonce);
      const selection = { startAt: nonce.selectionStartAt, endAt: nonce.selectionEndAt, inviteeTimezone: input.inviteeTimezone };
      const result = await confirmRoundRobin(this.repository, this.availability, {
        event: { ...event, durationMinutes: selectedDuration }, invitee, selection, nonceId: nonce.id, nonceHash, payloadHash,
        manageTokenId: createId(), manageTokenHash: await hashToken(manageToken, this.runtime.SESSION_SECRET),
        manageTokenExpiresAt: new Date(Date.parse(selection.startAt) + manageTokenLifetimeMs).toISOString(),
        attribution, clickIds, preferences, embedded: input.embedded ?? false,
      }, (assigned, bookingId, occurrenceId) => this.confirmationEmails({
        profile: assigned, event, invitee, preferences, ...selection, manageToken, bookingId, occurrenceId, calendarRequired: false,
      }), async (booking, assigned) => ({ kind: "created", booking: await this.toInitialConfirmation(booking, assigned, manageToken) }));
      return result.kind === "slot_taken" || result.kind === "blocked"
        ? await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce) ?? result : result;
    }
    const selection = await this.availability.verifyResolvedPublicSelection(profile, { ...event, ...(offer?.event.bookingLink ? {bookingLink:offer.event.bookingLink} : {}) }, input.startAt, new Date(), undefined, selectedDuration, undefined, waitlist?.startAt);
    if (selection.kind !== "valid") {
      const replay = await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce);
      if (replay) return replay;
      if (selection.kind === "invalid_duration") return selection;
      if (selection.kind === "calendar_unavailable") return { kind: "calendar_unavailable" };
      const occupiedStart = new Date(Date.parse(input.startAt) - event.beforeBufferMinutes * 60_000).toISOString();
      const occupiedEnd = new Date(Date.parse(nonce.selectionEndAt) + event.afterBufferMinutes * 60_000).toISOString();
      if ((await this.repository.listInternalClaims(occupiedStart, occupiedEnd, undefined, event.calendarFreeHostId)).length) return { kind: "slot_taken" };
      return { kind: "slot_invalid" };
    }
    if (selection.event.id !== event.id || selection.slot.endAt !== nonce.selectionEndAt) return { kind: "slot_invalid" };
    if ((await this.repository.limitExclusions(event.id, profile.timezone, selection.slot.startAt, selection.slot.endAt, invitee.email)).length) return await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce) ?? { kind: "slot_invalid" };
    const bookingId = createId();
    const occurrenceId = createId();
    const manageTokenId = createId();
    const hostDate = hostDateForInstant(selection.slot.startAt, profile.timezone);
    const expiresAt = new Date(Date.parse(selection.slot.startAt) + manageTokenLifetimeMs).toISOString();
    const postBookingRedirectUrl = bookingRedirect({
      event, redirect: route ? route.redirect : undefined,
      selection: { startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone },
      invitee, hostName: profile.name, bookingId, attribution,
    });
    const claimBase = {
      preferences, clickIds, embedded: input.embedded ?? false,
      attribution,
      postBookingRedirectUrl,
      bookingId, occurrenceId, nonceId: nonce.id, nonceHash, payloadHash, manageTokenId, manageTokenExpiresAt: expiresAt, event, invitee,
      selection: { startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone },
      hostTimezone: profile.timezone, hostDate,
      occupiedStartAt: new Date(Date.parse(selection.slot.startAt) - event.beforeBufferMinutes * 60_000).toISOString(),
      occupiedEndAt: new Date(Date.parse(selection.slot.endAt) + event.afterBufferMinutes * 60_000).toISOString(),
      now,
      calendarPayload: selection.calendarRequired !== false ? { bookingId, occurrenceId, icalUid: `dial-${bookingId}@dial`, eventTitle: event.title, startAt: selection.slot.startAt, endAt: selection.slot.endAt, hostTimezone: profile.timezone, lockedTimezone: event.bookingPolicy?.lockedTimezone, invitee: { name: invitee.name, email: invitee.email }, location: event.locationValue, locationType: event.locationType } : undefined,
    };
    if (event.groupCapacity != null && ((await this.repository.approvals.settings(event.id)).required || selection.calendarRequired !== false)) return { kind: "calendar_unavailable" };
    let quote = await this.payments?.quote(event.id, selectedDuration);
    if (event.groupCapacity != null && quote) return { kind: "payments_unavailable", reason: "Group seats currently support free events without saved-card fees only." };
    if (quote?.kind === "unavailable") return { kind: "payments_unavailable", reason: quote.reason };
    const paymentApproval = await this.repository.approvals.settings(event.id);
    if (offer?.event.bookingLink?.requestSlots && (quote || paymentApproval.required)) return { kind: "slot_invalid" };
    let entitlement: import("../payments/entitlement-repository").Redemption|undefined;
    if(input.redemption) {
      if(!this.payments || !quote || quote.saveCard || quote.taxRequired || paymentApproval.required)return {kind:"entitlement_refused",reason:"credit_payment_terms_unsupported",balance:0};
      const credit=await this.payments.entitlements.resolve(event.id,invitee.email,input.redemption.code,quote.snapshot.priceCents);
      if(credit.kind==='refused')return {kind:"entitlement_refused",reason:credit.reason,balance:credit.balance,...(credit.expiresAt?{expiresAt:credit.expiresAt}:{})};
      if(input.shownPaymentCents!==undefined && input.shownPaymentCents!==credit.dueNowCents)return {kind:"payment_terms_changed"};
      entitlement={id:credit.id,units:credit.units,at:credit.at,freeWindowHours:quote.snapshot.freeWindowHours,discountCents:credit.discountCents};
      quote=credit.dueNowCents>0?{...quote,amountCents:credit.dueNowCents,mode:"payment",snapshot:{...quote.snapshot,priceCents:credit.dueNowCents,dueNowCents:credit.dueNowCents,balanceCents:0,depositCents:0}}:undefined;
    }
    // PAY-003: a fee-bearing event needs the invitee's explicit consent to the stated amounts before anything is held.
    if (quote?.saveCard && !(input.cardConsent?.accepted === true && input.cardConsent.version === cardConsentVersion(quote.snapshot))) return { kind: "card_consent_required" };
    if (quote && this.payments) {
      const priced = quote.taxRequired ? await this.taxedQuote(quote, input.billingAddress, input.shownTaxCents, `event:${event.id}`) : { kind: "ready" as const, quote };
      if (priced.kind !== "ready") return paymentApproval.required && quote.mode==="payment" && priced.kind==="tax_changed" ? {kind:"payment_terms_changed"} : priced;
      if (paymentApproval.required && quote.mode==="payment" && (input.shownPaymentCents!==priced.quote.amountCents || input.shownPriceCents!==priced.quote.snapshot.priceCents))return {kind:"payment_terms_changed"};
      const approvalToken=paymentApproval.required ? await this.approvals.token(input.nonce) : undefined;
      const paid = await beginPaidConfirmation({ repository: this.repository, payments: this.payments, runtime: this.runtime, confirmationEmails: (manageToken, payment) => this.confirmationEmails({ profile, event, invitee, preferences, startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone, manageToken, bookingId, occurrenceId, calendarRequired: selection.calendarRequired, payment }) },
        { claim: {...claimBase,entitlement}, nonce: input.nonce, handle: input.handle, slug: input.slug, quote: priced.quote, durationMinutes: selectedDuration, consent: quote.saveCard ? { version: cardConsentVersion(quote.snapshot) } : undefined,...(approvalToken?{approval:{windowHours:paymentApproval.windowHours,tokenHash:await hashToken(approvalToken,this.runtime.SESSION_SECRET),url:new URL(`/manage/${approvalToken}`,this.runtime.APP_URL).toString()}}:{}) });
      if(paid.kind==="slot_taken" && entitlement) {
        const credit=await this.payments.entitlements.resolve(event.id,invitee.email,input.redemption?.code,entitlement.discountCents??entitlement.units);
        if(credit.kind==="refused")return {kind:"entitlement_refused",reason:credit.reason,balance:credit.balance,...(credit.expiresAt?{expiresAt:credit.expiresAt}:{})};
      }
      return paid.kind === "slot_taken" || paid.kind === "blocked" ? await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce) ?? paid : paid;
    }
    const manageToken = await this.managedTokenFromNonce(input.nonce);
    const manageTokenHash = await hashToken(manageToken, this.runtime.SESSION_SECRET);
    const emails = await this.confirmationEmails({ profile, event, invitee, preferences, startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone, manageToken, bookingId, occurrenceId, calendarRequired: selection.calendarRequired });
    const claimInput: BookingClaim = { ...claimBase, entitlement, manageTokenHash, emails };
    const approvalSettings=await this.repository.approvals.settings(event.id);
    if(approvalSettings.required){
      const token=await this.approvals.token(input.nonce),url=new URL(`/manage/${token}`,this.runtime.APP_URL).toString();
      const expiry=new Date(Math.min(Date.parse(selection.slot.startAt),Date.now()+approvalSettings.windowHours*3600000)).toISOString();
      const pending=await this.repository.approvals.hold(claimInput,await hashToken(token,this.runtime.SESSION_SECRET),approvalSettings.windowHours,await this.approvals.emails({title:event.title,startAt:selection.slot.startAt,endAt:selection.slot.endAt,expiresAt:expiry,inviteeName:invitee.name,inviteeEmail:invitee.email,publicUrl:url},"pending"));
      return pending?{kind:"approval_required",approval:{url,expiresAt:pending.expiresAt}}:{kind:"slot_taken"};
    }
    const claim = await this.repository.claim(claimInput);
    if (claim === "blocked" || claim === "slot_taken") {
      if(entitlement && claim==='slot_taken') {
        const credit=await this.payments!.entitlements.resolve(event.id,invitee.email,input.redemption?.code,entitlement.units);
        if(credit.kind==='refused')return {kind:'entitlement_refused',reason:credit.reason,balance:credit.balance,...(credit.expiresAt?{expiresAt:credit.expiresAt}:{})};
      }
      return await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce) ?? { kind: claim };
    }
    const booking = await this.repository.getById(bookingId);
    return booking ? { kind: "created", booking: await this.toInitialConfirmation(booking, profile, manageToken) } : { kind: "slot_taken" };
  }

  async confirmWeekly(input: RecurringConfirmationInput & { handle: string; slug: string }, preview: (now: Date) => Promise<WeeklyPreviewResult>) {
    const profile = await this.profiles.getPublicProfile(input.handle);
    if (!profile) return { kind: "not_found" as const };
    return confirmWeeklySeries({
      repository: this.repository, secret: this.runtime.SESSION_SECRET, manageLifetimeMs: manageTokenLifetimeMs, profile, preview, routing: this.routing,
      emails: (claim, manageToken) => this.confirmationEmails({
        profile, event: claim.event, invitee: claim.invitee, ...claim.selection, manageToken, bookingId: claim.bookingId, occurrenceId: claim.occurrenceId, calendarRequired: false, preferences: claim.preferences,
      }),
      receipt: (booking, token) => this.toInitialConfirmation(booking, profile, token),
    }, input);
  }

  async cancelWeekly(token: string, position: number, scope: SeriesCancellationScope) {
    const now = nowIso();
    const tokenHash = await hashToken(token, this.runtime.SESSION_SECRET);
    const access = await this.repository.findManageToken(tokenHash, now);
    if (!access) return { kind: "not_found" as const };
    if (access.status !== "active") return { kind: "expired" as const };
    const profile = await this.profiles.getProfile();
    const members = await this.repository.seriesMembers(access.booking.id, now);
    if (!profile || !members.some(member => member.position === position)) return { kind: "not_found" as const };
    const selected = members.filter(member => member.state !== "cancelled" && (scope === "one" ? member.position === position : member.position >= position));
    if (selected.some(member => !member.cancellationAllowed)) return { kind: "policy_blocked" as const };
    const targets = await Promise.all(selected.map(async member => {
      const booking = await this.repository.getById(member.bookingId);
      if (!booking || booking.state === "cancelled") return;
      return { booking, emails: await this.changeEmails(profile, booking, "booking_cancelled") };
    }));
    await this.repository.cancelWeeklySeries({ bookingId: access.booking.id, tokenHash, now, members: targets.filter(target => target !== undefined) });
    const current = await this.getManageBooking(token);
    if (current.kind === "found" && current.booking.series?.members.some(member => member.state !== "cancelled" && (scope === "one" ? member.position === position : member.position >= position))) {
      return { kind: "policy_blocked" as const };
    }
    return current;
  }

  /** PAY-005: the sales tax Stripe Tax calculates at the invitee's billing address, shown before anything is held. */
  async taxQuote(input: { handle: string; slug: string; nonce: string; startAt: string; inviteeTimezone: string; link?: string; address: BillingAddress }) {
    const found = await this.getPublicSelection(input);
    if (found.kind !== "found") return found;
    const nonce = await this.repository.getNonce(await hashToken(input.nonce, this.runtime.SESSION_SECRET));
    const duration = intervalDuration(found.selection.selection.startAt, found.selection.selection.endAt);
    if (!nonce || duration === undefined || !this.payments) return { kind: "not_found" as const };
    const quote = await this.payments.quote(nonce.eventTypeId, duration);
    if (quote?.kind === "unavailable") return { kind: "payments_unavailable" as const, reason: quote.reason };
    if (!quote?.taxRequired) return { kind: "not_taxed" as const };
    try {
      const { quote: taxed, figures } = await this.payments.taxFor(quote, input.address, `event:${nonce.eventTypeId}`);
      return { kind: "found" as const, tax: { taxCents: figures.taxCents, summary: figures.summary, dueNowCents: taxed.snapshot.dueNowCents, dueNowTaxCents: dueNowTaxCents(taxed.snapshot), dueNowTotalCents: taxed.amountCents, balanceTotalCents: taxed.snapshot.balanceCents + balanceTaxCents(taxed.snapshot) } };
    } catch { return { kind: "payments_unavailable" as const, reason: "tax_unavailable" }; }
  }

  /** Dial charges only the tax it showed: confirming repeats Stripe Tax at the same address and refuses another figure. */
  private async taxedQuote(quote: Quote, address: BillingAddress | undefined, shownTaxCents: number | undefined, reference: string) {
    if (!address) return { kind: "billing_address_required" as const };
    let taxed;
    try { taxed = await this.payments!.taxFor(quote, address, reference); } catch { return { kind: "payments_unavailable" as const, reason: "tax_unavailable" }; }
    const due = dueNowTaxCents(taxed.quote.snapshot);
    return due === shownTaxCents ? { kind: "ready" as const, quote: taxed.quote } : { kind: "tax_changed" as const, taxCents: due };
  }

  async getManageBooking(token: string, initialApproval = false) {
    const hash = await hashToken(token, this.runtime.SESSION_SECRET);
    const result = await this.repository.findManageToken(hash, nowIso());
    if (!result) {
      const approval = await this.repository.approvals.byToken(hash);
      return approval ? this.approvals.confirmation(approval, token, initialApproval) : { kind: "not_found" as const };
    }
    if (result.status !== "active") return { kind: "expired" as const };
    const profile = await this.profiles.getForHost(result.booking);
    if (!profile) return { kind: "not_found" as const };
    return { kind: "found" as const, booking: await this.toConfirmation(result.booking, profile, token) };
  }

  async getInvitationChange(action: InvitationAction, token: string) {
    const access = await this.changeAccess(token, action, "invitation");
    if (!access) return { kind: "not_found" as const };
    if (access.status !== "active") return { kind: "expired" as const };
    const profile = await this.profiles.getProfile();
    if (!profile) return { kind: "not_found" as const };
    const { booking } = access;
    return { kind: "found" as const, details: {
      event: { eventTitle: booking.eventTitle, durationMinutes: booking.durationMinutes },
      host: { name: profile.name, timezone: booking.hostTimezone },
      occurrence: { startAt: booking.occurrence.startAt, endAt: booking.occurrence.endAt },
      lockedTimezone: booking.lockedTimezone,
    } };
  }

  private async changeAccess(token: string, action: InvitationAction, scope?: "invitation") {
    if (!scope) return this.repository.findManageToken(await hashToken(token, this.runtime.SESSION_SECRET), nowIso());
    const claim = await readInvitationAction(action, token, this.runtime);
    const booking = claim && await this.repository.getById(claim.bookingId);
    if (!booking) return undefined;
    const active = booking.occurrence.id === claim.occurrenceId && booking.state !== "cancelled"
      && Date.parse(booking.occurrence.startAt) + manageTokenLifetimeMs > Date.now()
      && await this.repository.directInvitationLinksEnabled(booking.id, claim.occurrenceId);
    return { booking, status: active ? "active" as const : "expired" as const };
  }

  private rescheduleNonceHash(nonce: string, token: string, scope?: "invitation") {
    return hashToken(scope ? `dial.invitation-selection.v1:${token}:${nonce}` : nonce, this.runtime.SESSION_SECRET);
  }

  async getRescheduleAvailability(token: string, week?: string, inviteeTimezone?: string, durationMinutes?: number, scope?: "invitation") {
    const access = await this.changeAccess(token, "reschedule", scope);
    if (!access) return { kind: "not_found" as const };
    if (access.status !== "active") return { kind: "expired" as const };
    if (access.booking.changePolicy?.rescheduleReason) return { kind: "policy_blocked" as const, reason: access.booking.changePolicy.rescheduleReason };
    if (access.booking.state === "cancelled" || (Date.parse(access.booking.occurrence.startAt) <= Date.now() && !openRequest(access.booking))) return { kind: "policy_blocked" as const };
    if (!access.booking.eventTypeId) return { kind: "not_found" as const };
    const availability = await this.availability.listRescheduleWeek(access.booking.eventTypeId, access.booking.id, week, inviteeTimezone, new Date(), durationMinutes, access.booking.durationMinutes);
    if (availability && "kind" in availability) return availability;
    const event = await this.bookingLinks?.resolveForBooking(access.booking.id) ?? await this.eventTypes.getEventType(access.booking.eventTypeId);
    return availability && event ? { kind: "found" as const, availability: { ...availability, durationOptionsMinutes: event.durationOptionsMinutes } } : { kind: "not_found" as const };
  }

  /** A receipt URL is bound to the public host and event route, not just its capability. */
  async getPublicConfirmation(input: { handle: string; slug: string; token: string }) {
    const result = await this.repository.findManageToken(await hashToken(input.token, this.runtime.SESSION_SECRET), nowIso());
    if (!result) return { kind: "not_found" as const };
    if (result.status !== "active") return { kind: "expired" as const };
    const { booking } = result;
    const routeProfile = await this.profiles.getPublicProfile(input.handle);
    const routeHost = { calendarFreeHostId: booking.roundRobinPublicHostId ?? booking.calendarFreeHostId };
    if (!routeProfile || !sameSchedulingHost(routeProfile, routeHost) || booking.eventSlug !== input.slug) return { kind: "not_found" as const };
    const profile = booking.roundRobinPublicHostId ? await this.profiles.getForHost(booking) : routeProfile;
    return profile ? { kind: "found" as const, booking: await this.toConfirmation(booking, profile, input.token) } : { kind: "not_found" as const };
  }

  recoverOperatorCreation(input: OperatorCreationPayload) {
    return recoverOperatorBooking({ repository: this.repository, runtime: this.runtime }, input);
  }

  createForOperator(input: OperatorCreationPayload, poll?: PollBookingSource): Promise<OperatorBookingCreateResult> {
    return createOperatorBooking({ repository: this.repository, availability: this.availability, runtime: this.runtime, confirmationEmails: (email) => this.confirmationEmails(email) }, input, poll);
  }

  async listForOperator(filters: Parameters<BookingsRepository["listForOperator"]>[0]) {
    return this.repository.listForOperator(filters, nowIso());
  }

  exportForOperator(filters: Parameters<BookingsRepository["exportForOperator"]>[0]) {
    return this.repository.exportForOperator(filters, nowIso());
  }

  async listForOperatorWithCount(filters: Parameters<BookingsRepository["listForOperator"]>[0]) {
    const now = nowIso();
    const [bookings, totalCount] = await Promise.all([
      this.repository.listForOperator(filters, now),
      this.repository.countForOperator(filters, now),
    ]);
    return { bookings, totalCount };
  }

  /** The operator record adds PAY-003's terms, consent and money movements to the booking. */
  async getForOperator(id: string) {
    const booking = await this.repository.getById(id);
    if (!booking) return undefined;
    const [money, host] = await Promise.all([
      this.payments?.money.bookingMoney(id, booking.payment),
      booking.roundRobinPublicHostId ? this.profiles.getForHost(booking) : undefined,
    ]);
    return { ...booking, ...(money ? { money } : {}), ...(host ? { assignedHostName: host.name } : {}) };
  }

  async requestReschedule(id: string, operatorId: string, input: RescheduleRequestInput) {
    const booking = await this.repository.getById(id), profile = booking && await this.profiles.getForHost(booking);
    if (!booking || !profile) return { kind: "not_found" as const };
    if (!booking.eventTypeId || booking.state === "cancelled" || booking.occurrence.startAt <= nowIso()) return { kind: "not_available" as const };
    const storedManageUrl = await this.repository.storedManageUrl(id);
    const token = storedManageUrl ? undefined : createOpaqueToken();
    const manageUrl = storedManageUrl ?? new URL(`/manage/${token}`,this.runtime.APP_URL).toString();
    const capability = token ? {id:createId(),hash:await hashToken(token,this.runtime.SESSION_SECRET),expiresAt:new Date(Date.parse(booking.occurrence.startAt)+manageTokenLifetimeMs).toISOString()} : undefined;
    const result = await this.repository.requests.begin(booking,operatorId,input,requestEmail(booking,profile.name,manageUrl,input.message),nowIso(),capability);
    return result === "created" ? { kind: "created" as const, booking: await this.repository.getById(id) } : { kind: result };
  }

  async processRescheduleRequest(id: string, now = new Date()) {
    const booking = await this.repository.getById(id), profile = booking && await this.profiles.getForHost(booking);
    const request = booking?.rescheduleRequest, stamp = now.toISOString();
    if (!booking || !profile || !request || request.archiveHistorical || !["open","expired"].includes(request.state)) return;
    if (request.expiresAt <= stamp) {
      await this.repository.requests.expire(booking,stamp);
      if (request.releaseTime) await this.cancelForHost(booking, profile, { by: { cause: "request_expired" }, actor: { type: "system" }, reason: "no new time picked", mailActor: "the request expiry", now: stamp });
    } else {
      const manageUrl = await this.repository.storedManageUrl(id);
      if (manageUrl) await this.repository.requests.remind(booking,requestEmail(booking,profile.name,manageUrl,request.message,true),stamp);
    }
  }

  /** An operator cancels from the booking record; everything paid is refunded unless they chose less, with a reason. */
  async cancelForOperator(id: string, operatorId: string, reason?: string, refund?: { amountCents: number; reason: string }) {
    const booking = await this.repository.getById(id);
    const profile = booking && await this.profiles.getForHost(booking);
    if (!booking || !profile) return { kind: "not_found" as const };
    return this.cancelForHost(booking, profile, { by: { cause: "operator", operatorId, ...(refund ? { refund } : {}) }, actor: { type: "operator", id: operatorId }, reason: reason?.trim() || undefined, mailActor: "an operator", now: nowIso(), inviteeMailOnly: Boolean(booking.imported) });
  }

  /** PAY-003 (D4): every host-side cancellation refunds what was captured (in full unless an operator chose less),
   * charges no fee and voids any open balance or invoice, all committed with the cancellation that wins. */
  private async cancelForHost(booking: BookingRecord, profile: ProfileRecord, input: { by: HostCancellation; actor: Parameters<BookingsRepository["cancel"]>[1]; reason?: string; mailActor: string; now: string; inviteeMailOnly?: boolean }) {
    const plan = booking.state === "cancelled" ? undefined : await this.payments?.money.hostCancellationPlan(booking.id, input.now, input.by, cancelledAt(booking.id, input.now));
    if (plan && "kind" in plan) return plan;
    const emails = await this.changeEmails(profile, booking, "booking_cancelled", input.reason, { actor: input.mailActor, money: await this.cancellationMoney(booking, plan) });
    const cancelled = await this.repository.cancel(booking, input.actor, input.reason, input.now, input.inviteeMailOnly ? emails.filter(email => email.recipientRole === "invitee") : emails, plan?.statements);
    if (cancelled?.state === "cancelled") {
      if (cancelled.eventTypeId) await this.waitlists.advance({ eventId: cancelled.eventTypeId, startAt: cancelled.occurrence.startAt });
      await this.payments?.money.afterCancellation(booking.id);
    }
    return cancelled ? { kind: "cancelled" as const, booking: cancelled } : { kind: "not_found" as const };
  }

  /** Release an imported booking the source already cancelled: frees its time and buffers and records
   * the operator and reason in history, but sends no email, because the source already told the invitee. */
  async releaseImported(id: string, operatorId: string, reason: string) {
    const booking = await this.repository.getById(id);
    if (!booking || !booking.imported) return undefined;
    return this.repository.cancel(booking, { type: "operator", id: operatorId }, reason, nowIso(), []);
  }

  async rescheduleForOperator(input: { id: string; operatorId: string; startAt: string; inviteeTimezone: string; reason?: string; overridePublishedAvailability: boolean; durationMinutes?: number }) {
    if (!isIsoInstant(input.startAt) || !isCanonicalIanaTimeZone(input.inviteeTimezone)) return { kind: "invalid_timezone" as const };
    const booking = await this.repository.getById(input.id);
    if (!booking || !booking.eventTypeId) return { kind: "not_found" as const };
    const selection = await this.availability.verifyOperatorSelection(booking.eventTypeId, input.startAt, { overrideNoticeAndHorizon: input.overridePublishedAvailability, overridePublishedAvailability: input.overridePublishedAvailability }, new Date(), booking.id, input.durationMinutes, booking.durationMinutes);
    if (selection.kind !== "valid") return selection;
    if (booking.calendarState !== "not_required" && selection.calendarRequired === false) return { kind: "calendar_unavailable" as const };
    // An unsent capability has only a hash (for example after move-in). Issue its
    // first deliverable replacement together with the occurrence, never before it.
    const previousTokenId = await this.repository.getActiveManageTokenId(booking.id);
    const storedManageUrl = await this.repository.storedManageUrl(booking.id);
    const token = storedManageUrl ? undefined : createOpaqueToken();
    const manageCapability = token ? { previousTokenId, id: createId(), hash: await hashToken(token, this.runtime.SESSION_SECRET) } : undefined;
    const manageUrl = storedManageUrl ?? new URL(`/manage/${token}`, this.runtime.APP_URL).toString();
    const outcome = await this.repository.rescheduleForOperator({
      manageCapability,
      booking,
      operatorId: input.operatorId,
      reason: input.reason?.trim() || undefined,
      selection: { startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone },
      hostDate: hostDateForInstant(selection.slot.startAt, selection.profile.timezone),
      hostTimezone: selection.profile.timezone,
      occupiedStartAt: new Date(Date.parse(selection.slot.startAt) - selection.event.beforeBufferMinutes * 60_000).toISOString(),
      occupiedEndAt: new Date(Date.parse(selection.slot.endAt) + selection.event.afterBufferMinutes * 60_000).toISOString(),
      now: nowIso(),
      calendarPayload: selection.calendarRequired !== false ? { bookingId: booking.id, icalUid: booking.icalUid, eventTitle: selection.event.title, startAt: selection.slot.startAt, endAt: selection.slot.endAt, hostTimezone: selection.profile.timezone, lockedTimezone: booking.lockedTimezone, invitee: { name: booking.inviteeName, email: booking.inviteeEmail }, location: booking.locationValue, locationType: booking.locationType } : undefined,
      emails: await this.changeEmails(selection.profile, booking, "booking_changed", input.reason, { actor: "an operator", newStartAt: selection.slot.startAt, newEndAt: selection.slot.endAt, newInviteeTimezone: input.inviteeTimezone, manageUrl, calendarRequired: selection.calendarRequired }),
    });
    if (outcome === "slot_taken") return { kind: "slot_taken" as const };
    const updated = await this.repository.getById(booking.id);
    return updated ? { kind: "rescheduled" as const, booking: updated } : { kind: "slot_taken" as const };
  }

  async markAttendance(id: string, operatorId: string, status: "attended" | "no_show", note: string) {
    const booking = await this.repository.getById(id);
    if (!booking) return { kind: "not_found" as const };
    if (Date.parse(booking.occurrence.endAt) > Date.now()) return { kind: "not_ended" as const };
    await this.repository.markAttendance(booking, operatorId, status, note, nowIso());
    return { kind: "marked" as const, booking: await this.repository.getById(id) };
  }

  async reconcileCalendarChange(change: CalendarReconciliationChange): Promise<void> {
    await reconcileCalendarChange({
      repository: this.repository,
      probes: this.deletions.probes,
      cancelDeleted: (booking, providerEventId) => this.cancelDeletedInCalendar(booking, providerEventId),
      reconcileUntimedDeletion: async (booking, providerEventId) => {
        await this.deletions.probes.stage(booking.id, providerEventId, booking.occurrence.id, nowIso());
        await this.reconcileDeletionProbe(booking.id, providerEventId);
      },
    }, change);
  }

  async reconcileDeletionProbe(bookingId: string, providerEventId: string) {
    await reconcileDeletionProbe({ ...this.deletions, repository: this.repository, reconcilePresent: (event) => this.reconcileCalendarChange(event), cancel: (booking, eventId) => this.cancelDeletedInCalendar(booking, eventId) }, bookingId, providerEventId);
  }

  private async cancelDeletedInCalendar(booking: BookingRecord, providerEventId: string) {
    const profile = await this.profiles.getForHost(booking);
    if (!profile) throw new Error("Host profile is required to notify a managed-event deletion");
    await this.cancelForHost(booking, profile, { by: { cause: "calendar" }, actor: { type: "calendar_provider", id: providerEventId }, reason: "deleted_in_google_calendar", mailActor: "the connected calendar", now: nowIso() });
  }

  async calendarDeletionStatus(bookingId: string) {
    if (!await this.repository.getById(bookingId)) return undefined;
    return this.deletions.probes.list(bookingId);
  }

  async retryCalendarDeletion(bookingId: string, providerEventId: string) {
    if (!await this.repository.getById(bookingId)) return "booking_not_found" as const;
    if (!await this.deletions.probes.retry(bookingId, providerEventId, nowIso())) return "probe_not_failed" as const;
    await this.reconcileDeletionProbe(bookingId, providerEventId);
    return "retried" as const;
  }

  async rotateManageTokenForOperator(id: string) {
    const booking = await this.repository.getById(id);
    if (!booking) return undefined;
    return new ManageCapabilityService(this.repository, this.runtime).rotate(booking);
  }

  async restoreCalendarConflictForOperator(bookingId: string, conflictId: string) {
    const booking = await this.repository.getById(bookingId);
    if (!booking) return "booking_not_found" as const;
    if (booking.state === "cancelled") return "booking_cancelled" as const;
    const conflict = booking.calendarConflicts.find((entry) => entry.id === conflictId);
    if (!conflict) return "calendar_conflict_not_found" as const;
    if (conflict.occurrenceId !== booking.occurrence.id) return "calendar_conflict_not_current" as const;
    if (conflict.state === "restored") return "restored" as const;
    if (conflict.state !== "open") return "calendar_conflict_not_open" as const;
    return (await this.repository.restoreCalendarConflict(booking, conflictId, nowIso())) ? "restored" as const : "conflict_not_found" as const;
  }

  /** A confirmation nonce already holds 256 CSPRNG bits; deriving preserves a replayable token without storing raw capability material. */
  private managedTokenFromNonce(nonce: string) {
    return deriveOpaqueToken(nonce, this.runtime.SESSION_SECRET, "booking-manage.v1");
  }

  /** A booking confirmed through a payment hold (PAY-001, PAY-003) has a manage token derived from its payment-return capability. */
  private async replayManageToken(nonceId: string, nonce: string) {
    const hold = await this.payments?.holdForNonce(nonceId);
    return hold?.state === "confirmed" && this.payments ? this.payments.manageToken(await this.payments.returnToken(nonce)) : this.managedTokenFromNonce(nonce);
  }

  /** The money a cancellation mail states: the first payment and what the cancellation does about it. */
  private async cancellationMoney(booking: BookingRecord, plan: CancellationPlan | undefined) {
    const money = this.payments ? await this.payments.money.bookingMoney(booking.id, booking.payment) : undefined;
    const notes = cancellationNotes(money, plan);
    if (!money || !notes) return undefined;
    // An invoiced booking (PAY-005) has no first payment: its line is what the invoice collected, by invoice number.
    const invoice = money.movements.find(movement => movement.kind === "invoice");
    if (!money.payment && !money.consent && invoice) return { amount: formatUsdAmount(money.ledger.paidCents), reference: invoice.invoiceNumber ?? invoice.invoiceId ?? "", kind: "payment" as const, notes };
    return { amount: formatUsdAmount(money.payment?.amountCents ?? 0), reference: money.payment?.checkoutSessionId ?? "", kind: money.payment?.kind ?? "setup" as const, notes };
  }

  async getCalendarFile(token: string) {
    const result = await this.repository.findManageToken(await hashToken(token, this.runtime.SESSION_SECRET), nowIso());
    if (!result) return { kind: "not_found" as const };
    if (result.status !== "active") return { kind: "expired" as const };
    const { booking } = result;
    const direct = booking.state !== "cancelled" && await this.repository.directInvitationLinksEnabled(booking.id, booking.occurrence.id);
    const description = direct ? invitationActionDescription(await invitationActionUrls(booking.id, booking.occurrence.id, this.runtime)) : undefined;
    return { kind: "found" as const, ics: bookingIcs(booking, description) };
  }

  async contactHost(token: string, idempotencyKey: string, message?: string) {
    const access = await this.repository.findManageToken(await hashToken(token, this.runtime.SESSION_SECRET), nowIso());
    if (!access) return { kind: "not_found" as const };
    if (access.status !== "active") return { kind: "expired" as const };
    if (this.runtime.MAIL_PROVIDER === "rer" && !suppressesMail(this.runtime)) return { kind: "contact_unavailable" as const };
    await this.repository.contactHost(access.booking, idempotencyKey, message?.trim(), nowIso());
    return { kind: "sent" as const };
  }

  async cancelByManageToken(token: string, reason?: string) {
    const result = await this.cancelInvitee(token, reason);
    return result.kind === "cancelled"
      ? { kind: result.kind, booking: await this.toConfirmation(result.booking, result.profile, token) } : result;
  }

  async cancelByInvitation(token: string, reason?: string) {
    const result = await this.cancelInvitee(token, reason, "invitation");
    return result.kind === "cancelled" ? { kind: result.kind } : result;
  }

  private async cancelInvitee(token: string, reason?: string, scope?: "invitation") {
    const result = await this.changeAccess(token, "cancel", scope);
    if (!result) return { kind: "not_found" as const };
    if (result.status !== "active") return { kind: "expired" as const };
    if (result.booking.state !== "cancelled" && result.booking.changePolicy?.cancellationReason) return { kind: "policy_blocked" as const, reason: result.booking.changePolicy.cancellationReason };
    if (result.booking.state !== "cancelled" && (Date.parse(result.booking.occurrence.startAt) <= Date.now() && !openRequest(result.booking))) return { kind: "policy_blocked" as const };
    const profile = await this.profiles.getForHost(result.booking);
    if (!profile) return { kind: "not_found" as const };
    // PAY-003: the policy's refund or fee is decided at the cancellation time and its pending movements commit with
    // the cancellation that wins; a repeated cancel finds the booking cancelled and moves no more money.
    const now = nowIso();
    const plan = result.booking.state === "cancelled" ? undefined : await this.payments?.money.inviteeCancellationPlan(result.booking.id, result.booking.occurrence.startAt, now, cancelledAt(result.booking.id, now));
    const emails = await this.changeEmails(profile, result.booking, "booking_cancelled", reason, { actor: "the invitee", money: await this.cancellationMoney(result.booking, plan) });
    const booking = await this.repository.cancel(result.booking, { type: "invitee" }, reason?.trim() || undefined, now, emails, plan?.statements, scope ? result.booking.occurrence.id : undefined);
    if (scope && booking && booking.occurrence.id !== result.booking.occurrence.id) return { kind: "expired" as const };
    if (booking && booking.state !== "cancelled") return { kind: "policy_blocked" as const, reason: booking.changePolicy?.cancellationReason ?? "cancellation_cutoff" };
    if (booking?.eventTypeId) await this.waitlists.advance({ eventId: booking.eventTypeId, startAt: booking.occurrence.startAt });
    if (booking && plan?.statements.length) await this.payments?.money.afterCancellation(booking.id);
    return booking ? { kind: "cancelled" as const, booking, profile } : { kind: "not_found" as const };
  }

  async issueRescheduleSelection(token: string, startAt: string, inviteeTimezone: string, durationMinutes?: number, scope?: "invitation"): Promise<BookingSelectionResult | { kind: "expired" }> {
    if (!isIsoInstant(startAt) || !isCanonicalIanaTimeZone(inviteeTimezone)) return { kind: "invalid_timezone" };
    const access = await this.changeAccess(token, "reschedule", scope);
    if (!access) return { kind: "not_found" };
    if (access.status !== "active") return { kind: "expired" };
    if (access.booking.changePolicy?.rescheduleReason) return { kind: "policy_blocked", reason: access.booking.changePolicy.rescheduleReason };
    if ((Date.parse(access.booking.occurrence.startAt) <= Date.now() && !openRequest(access.booking))) return { kind: "policy_blocked" };
    const [profile, event] = await Promise.all([this.profiles.getForHost(access.booking), access.booking.eventTypeId ? this.bookingLinks?.resolveForBooking(access.booking.id).then(event=>event ?? this.eventTypes.getEventType(access.booking.eventTypeId!)) ?? this.eventTypes.getEventType(access.booking.eventTypeId) : undefined]);
    if (!profile || !event || event.status !== "published") return { kind: "slot_invalid" };
    if (openRequest(access.booking) && durationMinutes !== undefined && durationMinutes !== access.booking.durationMinutes) return {kind:"invalid_duration"};
    const verified = await this.availability.verifyManagedSelection(event.id, access.booking.id, startAt, new Date(), durationMinutes, access.booking.durationMinutes);
    if (verified.kind !== "valid") return verified;
    const rawNonce = createOpaqueToken();
    const now = nowIso();
    const expiresAt = new Date(Date.now() + nonceLifetimeMs).toISOString();
    await this.repository.createNonce({ nonceHash: await this.rescheduleNonceHash(rawNonce, token, scope), purpose: "reschedule", eventTypeId: event.id, bookingId: access.booking.id, selection: { startAt: verified.slot.startAt, endAt: verified.slot.endAt, inviteeTimezone }, expiresAt, now });
    return { kind: "issued", nonce: { nonce: rawNonce, expiresAt, selection: { startAt: verified.slot.startAt, endAt: verified.slot.endAt, inviteeTimezone } } };
  }

  async rescheduleByManageToken(input: InviteeReschedule) {
    const result = await this.rescheduleInvitee(input);
    return result.kind === "rescheduled" || result.kind === "replayed"
      ? { kind: result.kind, booking: await this.toConfirmation(result.booking, result.profile, input.token) } : result;
  }

  async rescheduleByInvitation(input: InviteeReschedule) {
    const result = await this.rescheduleInvitee(input, "invitation");
    return result.kind === "rescheduled" || result.kind === "replayed" ? { kind: "invitation_rescheduled" as const } : result;
  }

  private async rescheduleInvitee(input: InviteeReschedule, scope?: "invitation") {
    if (!isIsoInstant(input.startAt) || !isCanonicalIanaTimeZone(input.inviteeTimezone)) return { kind: "invalid_nonce" as const };
    const access = await this.changeAccess(input.token, "reschedule", scope);
    if (!access) return { kind: "not_found" as const };
    if (access.status !== "active") return { kind: "expired" as const };
    const nonceHash = await this.rescheduleNonceHash(input.nonce, input.token, scope);
    const nonce = await this.repository.getNonce(nonceHash);
    const now = nowIso();
    if (!nonce?.consumedAt) {
      if (access.booking.changePolicy?.rescheduleReason) return { kind: "policy_blocked" as const, reason: access.booking.changePolicy.rescheduleReason };
      if (Date.parse(access.booking.occurrence.startAt) <= Date.now() && !openRequest(access.booking)) return { kind: "policy_blocked" as const };
    }
    if (!nonce) return { kind: "invalid_nonce" as const };
    if (nonce.purpose !== "reschedule" || nonce.bookingId !== access.booking.id || nonce.selectionStartAt !== input.startAt || nonce.inviteeTimezone !== input.inviteeTimezone) return { kind: "invalid_nonce" as const };
    if (nonce.expiresAt <= now && !nonce.consumedAt) return { kind: "expired_nonce" as const };
    const payloadHash = await hashConfirmationPayload({ startAt: input.startAt, inviteeTimezone: input.inviteeTimezone, name: "", email: "", answers: { reason: input.reason?.trim() ?? "" }, ...(input.durationMinutes === undefined ? {} : { durationMinutes: input.durationMinutes }) });
    const profile = await this.profiles.getForHost(access.booking);
    if (!profile) return { kind: "not_found" as const };
    if (nonce.consumedAt) {
      if (nonce.payloadHash !== payloadHash) return { kind: "payload_mismatch" as const };
      const booking = await this.repository.getByConsumedNonce(nonce);
      return booking ? { kind: "replayed" as const, booking, profile } : { kind: "invalid_nonce" as const };
    }
    const event = access.booking.eventTypeId ? await this.bookingLinks?.resolveForBooking(access.booking.id) ?? await this.eventTypes.getEventType(access.booking.eventTypeId) : undefined;
    if (!event || event.status !== "published") return { kind: "slot_invalid" as const };
    const selectedDuration = intervalDuration(nonce.selectionStartAt, nonce.selectionEndAt);
    if (selectedDuration === undefined || (openRequest(access.booking) && selectedDuration !== access.booking.durationMinutes)) return { kind: "invalid_nonce" as const };
    const requestedDuration = input.durationMinutes ?? selectedDuration;
    if (resolveEventDuration(event, requestedDuration, access.booking.durationMinutes) === undefined) return { kind: "invalid_duration" as const };
    if (requestedDuration !== selectedDuration) return { kind: "invalid_nonce" as const };
    const verified = await this.availability.verifyManagedSelection(event.id, access.booking.id, input.startAt, new Date(), selectedDuration, access.booking.durationMinutes);
    if (verified.kind === "invalid_duration") return verified;
    if (verified.kind !== "valid" || verified.slot.endAt !== nonce.selectionEndAt) return verified.kind === "calendar_unavailable" ? { kind: "calendar_unavailable" as const } : { kind: "slot_invalid" as const };
    if (access.booking.calendarState !== "not_required" && verified.calendarRequired === false) return { kind: "calendar_unavailable" as const };
    const existingManageUrl = scope ? await this.repository.storedManageUrl(access.booking.id) : new URL(`/manage/${input.token}`, this.runtime.APP_URL).toString();
    const replacement = existingManageUrl ? undefined : createOpaqueToken();
    const manageCapability = replacement ? { id: createId(), hash: await hashToken(replacement, this.runtime.SESSION_SECRET) } : undefined;
    const manageUrl = existingManageUrl ?? new URL(`/manage/${replacement}`, this.runtime.APP_URL).toString();
    const emails = await this.changeEmails(profile, access.booking, "booking_changed", input.reason, { actor: "the invitee", newStartAt: verified.slot.startAt, newEndAt: verified.slot.endAt, newInviteeTimezone: input.inviteeTimezone, manageUrl, calendarRequired: verified.calendarRequired });
    const outcome = await this.repository.reschedule({
      booking: access.booking, manageCapability, nonceId: nonce.id, nonceHash, payloadHash, reason: input.reason?.trim() || undefined,
      selection: { startAt: verified.slot.startAt, endAt: verified.slot.endAt, inviteeTimezone: input.inviteeTimezone },
      hostDate: hostDateForInstant(verified.slot.startAt, profile.timezone),
      hostTimezone: profile.timezone,
      occupiedStartAt: new Date(Date.parse(verified.slot.startAt) - event.beforeBufferMinutes * 60_000).toISOString(),
      occupiedEndAt: new Date(Date.parse(verified.slot.endAt) + event.afterBufferMinutes * 60_000).toISOString(),
      now,
      calendarPayload: verified.calendarRequired !== false ? { bookingId: access.booking.id, icalUid: access.booking.icalUid, eventTitle: event.title, startAt: verified.slot.startAt, endAt: verified.slot.endAt, hostTimezone: profile.timezone, lockedTimezone: access.booking.lockedTimezone, invitee: { name: access.booking.inviteeName, email: access.booking.inviteeEmail }, location: access.booking.locationValue, locationType: access.booking.locationType } : undefined,
      emails,
    });
    if (outcome === "slot_taken") {
      const current = await this.repository.getById(access.booking.id);
      if (scope && current && (current.occurrence.id !== access.booking.occurrence.id || current.state === "cancelled")) return { kind: "expired" as const };
      if (current?.changePolicy?.rescheduleReason) return { kind: "policy_blocked" as const, reason: current.changePolicy.rescheduleReason };
      return { kind: "slot_taken" as const };
    }
    const booking = await this.repository.getById(access.booking.id);
    return booking ? { kind: "rescheduled" as const, booking, profile } : { kind: "slot_taken" as const };
  }

  private async confirmationReplay(nonceHash: string, payloadHash: string, profile: ProfileRecord, nonce: string) {
    const consumed = await this.repository.getNonce(nonceHash);
    if (!consumed?.consumedAt || consumed.payloadHash !== payloadHash) return undefined;
    const stored = await this.repository.getByConsumedNonce(consumed);
    return stored ? { kind: "replayed" as const, booking: await this.toInitialConfirmation(stored, await this.profiles.getForHost(stored) ?? profile, await this.replayManageToken(consumed.id, nonce)) } : undefined;
  }

  private async toInitialConfirmation(booking: BookingRecord, profile: ProfileRecord, token: string): Promise<BookingConfirmation> {
    return { ...await this.toConfirmation(booking, profile, token), bookingReference: booking.id, ...(booking.postBookingRedirectUrl ? { postBookingRedirectUrl: booking.postBookingRedirectUrl } : {}) };
  }

  private async toConfirmation(booking: BookingRecord, profile: ProfileRecord, manageToken: string): Promise<BookingConfirmation> {
    const money = this.payments ? await this.payments.money.bookingMoney(booking.id, booking.payment) : undefined;
    const payment = paymentSummary(money, booking.occurrence.startAt, booking.state !== "cancelled", nowIso(), money && this.payments ? (await this.payments.settings()).effectiveBusinessName : "");
    const locationValue = booking.locationType === "google_meet" ? booking.meetingUrl ?? undefined : booking.locationValue;
    const locationState = locationValue ? "ready" as const : "pending" as const;
    const manageUrl = new URL(`/manage/${manageToken}`, this.runtime.APP_URL).toString();
    const members = await this.repository.seriesMembers(booking.id, nowIso());
    const position = members.find(member => member.bookingId === booking.id)?.position;
    return {
      ...(position === undefined ? {} : { series: { position, members: members.map(({ position, startAt, endAt, state, cancellationAllowed }) => ({ position, startAt, endAt, state, cancellationAllowed })) } }),
      bookingReference: booking.id,
      ...(booking.preferences ? { preferences: booking.preferences } : {}),
      guests: await this.repository.guests.list(booking.id), guestLimit: await this.repository.guests.bookingLimit(booking.id),
      ...(booking.rescheduleRequest ? { rescheduleRequest: booking.rescheduleRequest } : {}),
      ...(booking.lockedTimezone ? { lockedTimezone: booking.lockedTimezone, browserTimezone: booking.browserTimezone ?? null } : {}),
      ...(booking.changePolicy ? { changePolicy: booking.changePolicy } : {}),
      event: { eventTitle: booking.eventTitle, durationMinutes: booking.durationMinutes },
      host: { name: profile.name, timezone: booking.hostTimezone, avatarKey: profile.avatarKey },
      occurrence: { startAt: booking.occurrence.startAt, endAt: booking.occurrence.endAt, sequence: booking.occurrence.sequence },
      inviteeTimezone: booking.inviteeTimezone,
      location: { label: booking.locationLabel, state: locationState, ...(locationValue ? { value: locationValue } : {}) },
      calendarState: booking.calendarState,
      meetingState: booking.meetingState,
      manageUrl,
      icsUrl: new URL(`/api/public/manage/${manageToken}/calendar.ics`, this.runtime.APP_URL).toString(),
      state: booking.state,
      ...(payment ? { payment } : {}),
      ...(this.payments ? {entitlement:await this.payments.entitlements.forBooking(booking.id)} : {}),
    };
  }

  private async confirmationEmails(input: { preferences?: BookingPreferences; profile: ProfileRecord; event: EventTypeRecord; invitee: { name: string; email: string; answers: Record<string, string | string[]>; guests?: string[] }; startAt: string; endAt: string; inviteeTimezone: string; browserTimezone?: string | null; manageToken: string; bookingId: string; occurrenceId: string; calendarRequired?: boolean; payment?: PaymentMailFacts }): Promise<BookingEmail[]> {
    const { profile, event, invitee, startAt, endAt, inviteeTimezone, manageToken, bookingId } = input;
    // Older pending claims were serialized before the event record included its language.
    const confirmationLanguage = input.preferences?.language ?? event.confirmationLanguage
      ?? (await this.confirmationLanguages.read(event.id))?.confirmationLanguage;
    if (!confirmationLanguage) throw new Error("Event disappeared before confirmation content was queued.");
    const manageUrl = new URL(`/manage/${manageToken}`, this.runtime.APP_URL).toString();
    const location = event.locationType === "google_meet" ? "Google Meet link pending" : event.locationValue;
    const answerDetails = event.questions.flatMap((question) => {
      const answer = question.key ? invitee.answers[question.key] : undefined;
      return answer === undefined ? [] : [{ label: question.label, value: Array.isArray(answer) ? answer.join(", ") : answer }];
    });
    // Managed mail carries the private Add to calendar link in both mail parts;
    // its relay does not accept attachments. Direct providers also carry the file.
    const direct = this.runtime.MAIL_PROVIDER !== "rer" && await this.repository.eventDirectInvitationLinksEnabled(event.id);
    const actionDescription = direct ? invitationActionDescription(await invitationActionUrls(bookingId, input.occurrenceId, this.runtime)) : undefined;
    const calendarFile = this.runtime.MAIL_PROVIDER === "rer" ? {} : { attachments: [{ filename: "booking.ics", contentBase64: base64(initialBookingIcs({ bookingId, lockedTimezone: event.bookingPolicy?.lockedTimezone ?? undefined, eventTitle: event.title, startAt, endAt, location, createdAt: nowIso(), actionDescription })), contentType: "text/calendar" }] };
    // Calendar-free pools have no host mailbox configured. Keep the existing
    // single-host mail preferences out of pooled bookings.
    const operators = event.roundRobin ? [] : await this.repository.listOperatorRecipients();
    const details = {
      hostName: profile.name, eventTitle: event.title, startAt, endAt, durationMinutes: (Date.parse(endAt) - Date.parse(startAt)) / 60_000,
      lockedTimezone: event.bookingPolicy?.lockedTimezone ?? undefined, browserTimezone: input.browserTimezone === undefined ? inviteeTimezone : input.browserTimezone,
      inviteeTimezone, hostTimezone: profile.timezone, locationType: event.locationType, locationLabel: event.locationLabel,
      locationValue: event.locationValue, calendarState: input.calendarRequired === false ? "not_required" : "pending",
      inviteeName: invitee.name, inviteeEmail: invitee.email, answers: answerDetails,
      ...(input.payment ? { payment: input.payment } : {}),
    };
    return [
      { to: invitee.email, recipientRole: "invitee", messageKind: "confirmation", confirmationLanguage, timeFormat: input.preferences?.timeFormat, manageUrl, subject: `${confirmationLanguage === "es" ? spanishConfirmation.subject : "Confirmed"}: ${event.title}`, ...bookingConfirmationMail({ ...details, confirmationLanguage, timeFormat: input.preferences?.timeFormat, recipientRole: "invitee", manageUrl }), ...calendarFile },
      ...(invitee.guests ?? []).map(to => guestNotice({ eventTitle: event.title, startAt, endAt, location: event.locationType === "google_meet" ? undefined : event.locationValue }, to, "confirmation")),
      ...operators.map(({ email: to, id, generation }) => ({ to, operatorAccess: { id, generation }, recipientRole: "operator" as const, subject: `New booking: ${event.title}`, ...bookingConfirmationMail({ ...details, recipientRole: "operator" }) })),
    ];
  }

  private async changeEmails(profile: ProfileRecord, booking: BookingRecord, template: "booking_changed" | "booking_cancelled", reason?: string, change: { actor: string; newStartAt?: string; newEndAt?: string; newInviteeTimezone?: string; manageUrl?: string; calendarRequired?: boolean; money?: { amount: string; reference: string; kind: "payment" | "deposit" | "setup"; notes: string[] } } = { actor: "the invitee" }): Promise<BookingEmail[]> {
    const operators = booking.roundRobinPublicHostId ? [] : await this.repository.listOperatorRecipients();
    const changed = template === "booking_cancelled";
    const normalizedReason = reason?.trim() || undefined;
    const inviteeManageUrl = changed ? undefined : change.manageUrl ?? await this.repository.storedManageUrl(booking.id);
    if (!changed && !inviteeManageUrl) throw new Error("Missing invitee manage capability for reschedule notification");
    const startAt = change.newStartAt ?? booking.occurrence.startAt;
    const endAt = change.newEndAt ?? booking.occurrence.endAt;
    const mailDetails = {
      lockedTimezone: booking.lockedTimezone, browserTimezone: booking.browserTimezone,
      previousLockedTime: booking.lockedTimezone ? formatTimeRange(booking.occurrence.startAt, booking.occurrence.endAt, booking.lockedTimezone, true) : undefined,
      hostName: profile.name,
      eventTitle: booking.eventTitle,
      startAt,
      endAt,
      durationMinutes: (Date.parse(endAt) - Date.parse(startAt)) / 60_000,
      inviteeTimezone: change.newInviteeTimezone ?? booking.inviteeTimezone,
      hostTimezone: booking.hostTimezone,
      locationType: booking.locationType,
      locationLabel: booking.locationLabel,
      locationValue: booking.locationValue,
      meetingUrl: booking.meetingUrl,
      calendarState: (change.calendarRequired ?? (booking.calendarState !== "not_required")) ? "pending" : "not_required",
      actor: change.actor,
      previousInviteeTime: renderTimeRange(booking.occurrence.startAt, booking.occurrence.endAt, booking.inviteeTimezone),
      previousHostTime: renderTimeRange(booking.occurrence.startAt, booking.occurrence.endAt, booking.hostTimezone),
      reason: normalizedReason,
      inviteeName: booking.inviteeName,
      inviteeEmail: booking.inviteeEmail,
      ...(change.money ? { payment: change.money } : booking.payment ? { payment: { amount: formatUsdAmount(booking.payment.amountCents), reference: booking.payment.checkoutSessionId, kind: booking.payment.kind } } : {}),
    };
    if (changed) {
      const template = { kind: "booking-cancellation" as const, hostName: profile.name, actor: change.actor, ...(normalizedReason ? { reason: normalizedReason } : {}), ...(change.money ? { payment: change.money } : {}) };
      const inviteeMail = bookingCancellationMail({ ...mailDetails, calendarState: (change.calendarRequired ?? (booking.calendarState !== "not_required")) ? "pending" : "not_required", actor: template.actor, reason: template.reason, recipientRole: "invitee", inviteeName: booking.inviteeName, inviteeEmail: booking.inviteeEmail });
      return [
        { to: booking.inviteeEmail, recipientRole: "invitee" as const, messageKind: "cancellation", subject: inviteeMail.subject, text: inviteeMail.text, html: inviteeMail.html, mailTemplate: template },
        ...(await this.repository.guests.list(booking.id)).map(to => guestNotice({ eventTitle: booking.eventTitle, startAt, endAt, location: booking.meetingUrl ?? booking.locationValue }, to, "cancellation")),
        ...operators.map(({ email: to, id, generation }) => {
          const operatorMail = bookingCancellationMail({ ...mailDetails, calendarState: (change.calendarRequired ?? (booking.calendarState !== "not_required")) ? "pending" : "not_required", actor: template.actor, reason: template.reason, recipientRole: "operator", inviteeName: booking.inviteeName, inviteeEmail: booking.inviteeEmail });
          return { to, operatorAccess: { id, generation }, recipientRole: "operator" as const, subject: operatorMail.subject, text: operatorMail.text, html: operatorMail.html, mailTemplate: template };
        }),
      ];
    }
    const inviteeMail = bookingChangeHtml({ ...mailDetails, recipientRole: "invitee", ...(inviteeManageUrl ? { manageUrl: inviteeManageUrl } : {}) });
    return [
      { to: booking.inviteeEmail, recipientRole: "invitee", messageKind: "reschedule", changeReason: normalizedReason, subject: `Rescheduled: ${booking.eventTitle}`, text: inviteeMail.text, ...(inviteeManageUrl ? { manageUrl: inviteeManageUrl } : {}), html: inviteeMail.html },
      ...(await this.repository.guests.list(booking.id)).map(to => guestNotice({ eventTitle: booking.eventTitle, startAt, endAt, location: booking.meetingUrl ?? booking.locationValue }, to, "reschedule")),
      ...operators.map(({ email: to, id, generation }) => {
        const operatorMail = bookingChangeHtml({ ...mailDetails, recipientRole: "operator" });
        return { to, operatorAccess: { id, generation }, recipientRole: "operator" as const, subject: `Rescheduled: ${booking.eventTitle}`, text: operatorMail.text, html: operatorMail.html };
      }),
    ];
  }
}

function formatUsdAmount(cents: number) { return `$${(cents / 100).toFixed(2)} USD`; }

function isIsoInstant(value: string) {
  return Number.isFinite(Date.parse(value)) && value.endsWith("Z");
}

function base64(value: string) {
  let encoded = "";
  for (const byte of new TextEncoder().encode(value)) encoded += String.fromCharCode(byte);
  return btoa(encoded);
}

function renderTimeRange(startAt: string, endAt: string, timeZone: string) {
  return formatTimeRange(startAt, endAt, timeZone);
}

function openRequest(booking: BookingRecord) { return !booking.rescheduleRequest?.archiveHistorical && booking.rescheduleRequest?.state === "open" && booking.rescheduleRequest.expiresAt > nowIso(); }
