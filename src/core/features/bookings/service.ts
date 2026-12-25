import { spanishConfirmation, type EventConfirmationLanguages } from "../locales";
import { clickIdsSchema, type ClickIds } from "../analytics";
import type { BookingDelegation } from "./delegation";
import { ApprovalService } from "./approval-service";
import type { ApprovalSettings } from "./approvals";
import { guestNotice, normalizedGuests } from "./guests";
import type { BookingLinksService } from "../booking-links";
import { offeredLocations, resolveBookingLocation } from "../event-types";
import { suppressesMail } from "../../platform/mail/development";
import type { RescheduleRequestInput } from "./reschedule-requests";
import { requestEmail } from "./reschedule-request-mail";
import { bookingRedirect, cleanAttribution, type BookingAttribution } from "./link-context";
import { eventDurationOptions, resolveEventDuration } from "../../shared/event-duration";
import type { FieldIssue } from "../../shared/field-issues";
import { normalizePhoneNumber, phoneReading } from "../../shared/phone";
import type { BookingMessage } from "./messages";
import { intervalDuration } from "./duration";
import type { BookingMailDraft } from "../delivery";
import { noAddress } from "../../shared/no-address";
import { deskPhone } from "./desk-client";
import { belowNoticeNote, besideNote, createOperatorBooking, planOperatorBooking, recoverOperatorBooking, type OperatorBookingCreateResult } from "./operator-creation";
import type { OperatorCreationPayload } from "./operator-creation-receipts";
export type { OperatorBookingCreateResult } from "./operator-creation";
import type { AvailabilityService } from "../availability";
import { toPublicEventType, type EventTypeRecord, type EventTypesService } from "../event-types";
import { toPublicProfile, type HostProfileService, type ProfileRecord } from "../host-profile";
import { createOpaqueToken, deriveOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { formatMoney, type Currency } from "../../shared/currency";
import { createId, nowIso } from "../../shared/ids";
import { isCanonicalIanaTimeZone } from "../../shared/scheduling";
import type { PersonFilter, PersonRef } from "../../shared/people-sql";
import type { RuntimeEnvironment } from "../../shared/runtime-env";
import { hostDateForInstant } from "../availability";
import { BookingsRepository } from "./repository";
import { reconcileCalendarChange, type CalendarReconciliationChange } from "./calendar-reconciliation";
import { firstManageLink } from "./first-manage-link";
import { ManageCapabilityService } from "./manage-capability";
import type { BookingClaim, BookingConfirmation, BookingEmail, BookingNonce, BookingRecord } from "./types";
import { askedByInvitee, validateInvitee } from "./types";
import { toolActorId, type BookingTool } from "./tool-actor";
import { bookingIcs, initialBookingIcs } from "./calendar-file";
import { reconcileDeletionProbe, type DeletionReconciliationDependencies } from "./deletion-reconciliation";
import { bookingCancellationMail, bookingChangeHtml, bookingConfirmationMail, formatTimeRange } from "../delivery/mail";
import { type BillingAddress, type CancellationPlan, type HostCancellation, type PaymentsService, type Quote } from "../payments";
import { balanceTaxCents, cardConsentVersion, dueNowTaxCents } from "../../shared/payment-terms";
import { beginPaidConfirmation, paidReplay, type PaymentStep } from "./paid-confirmation";
import { cancellationNotes, paymentSummary, selectionPayment, type PaymentMailLines } from "./money-presentation";

const nonceLifetimeMs = 30 * 60 * 1000;
const manageTokenLifetimeMs = 90 * 24 * 60 * 60 * 1000;
/** Money statements of a cancellation commit only with the cancellation that won at `now`. */
const cancelledAt = (bookingId: string, now: string) => ({ sql: "EXISTS (SELECT 1 FROM bookings WHERE id = ? AND state = 'cancelled' AND cancelled_at = ?)", params: [bookingId, now] });

type OperatorMove = { id: string; operatorId: string; startAt: string; inviteeTimezone: string; reason?: string; overridePublishedAvailability: boolean; durationMinutes?: number; toEventTypeId?: string; belowNotice?: boolean; besideAnother?: boolean };
/** Stands for the private link in a mail that is only shown. It opens nothing. */
const draftToken = "draft";
/** Whether a move must reach a calendar entry Dial made or has queued. A moved-in booking has none until Dial first changes it,
 * so a host without a connected calendar can move it. */
const owesCalendarEntry = (booking: BookingRecord) => booking.calendarState !== "not_required"
  && !(booking.imported && !booking.calendarProviderEventId && booking.calendarState === "succeeded");
const visitOf = (booking: BookingRecord, profile: ProfileRecord) => ({ eventTypeId: booking.eventTypeId, eventTitle: booking.eventTitle, inviteeName: booking.inviteeName, hostName: profile.name,
  inviteeTimezone: booking.inviteeTimezone, hostTimezone: booking.hostTimezone, lockedTimezone: booking.lockedTimezone ?? null, startAt: booking.occurrence.startAt, endAt: booking.occurrence.endAt,
  locationType: booking.locationType, locationLabel: booking.locationLabel, locationValue: booking.locationValue, meetingUrl: booking.meetingUrl });

export type BookingSelectionResult =
  | { kind: "issued"; nonce: BookingNonce }
  | { kind: "not_found" | "slot_invalid" | "calendar_unavailable" | "invalid_timezone" | "invalid_duration" }
  | { kind: "policy_blocked"; reason?: string }
  | { kind: "payments_unavailable"; reason: string };
export type BookingConfirmationResult =
  | {kind:"entitlement_refused";reason:string;balance:number;expiresAt?:string;currency:Currency}
  | { kind: "approval_required"; approval: { url:string; expiresAt:string } }
  | { kind: "created"; booking: BookingConfirmation }
  | { kind: "replayed"; booking: BookingConfirmation }
  | { kind: "invalid_nonce" | "expired_nonce" | "slot_invalid" | "calendar_unavailable" | "payload_mismatch" | "slot_taken" | "blocked" | "invalid_duration" | "card_consent_required" | "billing_address_required" | "payment_terms_changed" }
  | { kind: "invalid_answers"; issues: FieldIssue[] }
  | { kind: "tax_changed"; taxCents: number }
  | { kind: "payment_required"; payment: PaymentStep }
  | { kind: "payments_unavailable"; reason: string };
export type PublicSelectionLookupResult =
  | {
    kind: "found";
    selection: {
      nonce: string;
      guestLimit: number;
      approval?: {windowHours:number;allowedPaymentMethods:["card","link"];paymentMethodReason:"approval_requires_card_or_link"};
      expiresAt: string;
      selection: { startAt: string; endAt: string; hostTimezone: string; inviteeTimezone: string };
      event: ReturnType<typeof toPublicEventType>;
      host: ReturnType<typeof toPublicProfile>;
      payment?: ReturnType<typeof selectionPayment>;
    };
  }
  | { kind: "not_found" | "expired" };

export class BookingsService {
  private readonly approvals:ApprovalService;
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
  ) { this.approvals=new ApprovalService({repository,availability,profiles,eventTypes,runtime,payments,confirmationEmails:input=>this.confirmationEmails(input),toConfirmation:(booking,profile,token)=>this.toConfirmation(booking,profile,token)}); }

  async approvalSettings(eventId:string){return this.approvals.settings(eventId);}
  async saveApprovalSettings(eventId:string,input:ApprovalSettings, preserveRequired = false){return this.approvals.saveSettings(eventId,input,preserveRequired);}
  async pendingApprovals(page?: { limit: number; offset: number; person?: PersonFilter }) { return this.approvals.pending(page); }
  async dueApprovals(){return this.approvals.due();}
  async expireApproval(id:string){return this.approvals.expire(id);}
  async decideApproval(id:string,operatorId:string,decision:"approve"|"decline",reason?:string){return this.approvals.decide(id,operatorId,decision,reason);}
  async cancelApproval(id:string,operatorId:string,reason?:string){return this.approvals.decide(id,operatorId,"decline",reason?.trim() || "The host cancelled this request.");}

  /** Which event a booking selection is for, and whether it already made its booking. A move's selection
   * or a private link's cannot be given to another person, so a shared page does not take it. */
  async selectionHolder(nonce: string) {
    const held = await this.repository.getNonce(await hashToken(nonce, this.runtime.SESSION_SECRET));
    return held?.purpose === "confirm" && !held.linkId ? { eventTypeId: held.eventTypeId, consumed: Boolean(held.consumedAt) } : undefined;
  }
  /** On a shared page the same selection can go to another person until it makes a booking. */
  async moveSelection(nonce: string, eventTypeId: string) { return this.repository.moveNonce(await hashToken(nonce, this.runtime.SESSION_SECRET), eventTypeId); }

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

  async issuePublicSelection(handle: string, slug: string, startAt: string, inviteeTimezone: string, durationMinutes?: number, link?: string): Promise<BookingSelectionResult> {
    if (!isCanonicalIanaTimeZone(inviteeTimezone) || !isIsoInstant(startAt)) return { kind: "invalid_timezone" };
    const verified = await this.availability.verifyPublicSelection(handle, slug, startAt, new Date(), undefined, durationMinutes, undefined, link);
    if (verified.kind !== "valid") return verified;
    const quote = await this.payments?.quote(verified.event.id, intervalDuration(verified.slot.startAt, verified.slot.endAt) ?? 0);
    if (quote?.kind === "unavailable") return { kind: "payments_unavailable", reason: quote.reason };
    const rawNonce = createOpaqueToken();
    const now = nowIso();
    const expiresAt = new Date(Date.now() + nonceLifetimeMs).toISOString();
    await this.repository.createNonce({
      nonceHash: await hashToken(rawNonce, this.runtime.SESSION_SECRET),
      purpose: "confirm",
      linkId: verified.event.bookingLink?.id,
      eventTypeId: verified.event.id,
      selection: { startAt: verified.slot.startAt, endAt: verified.slot.endAt, inviteeTimezone },
      expiresAt,
      now,
    });
    return { kind: "issued", nonce: { nonce: rawNonce, expiresAt, selection: { startAt: verified.slot.startAt, endAt: verified.slot.endAt, inviteeTimezone } } };
  }

  async getPublicSelection(input: { handle: string; slug: string; nonce: string; startAt: string; inviteeTimezone: string; link?: string }): Promise<PublicSelectionLookupResult> {
    if (!isIsoInstant(input.startAt) || !isCanonicalIanaTimeZone(input.inviteeTimezone)) return { kind: "not_found" };
    const nonce = await this.repository.getNonce(await hashToken(input.nonce, this.runtime.SESSION_SECRET));
    if (!nonce || nonce.purpose !== "confirm") return { kind: "not_found" };
    if (nonce.consumedAt || nonce.expiresAt <= nowIso()) return { kind: "expired" };
    if (nonce.selectionStartAt !== input.startAt || nonce.inviteeTimezone !== input.inviteeTimezone) return { kind: "not_found" };
    const [profile, event] = await Promise.all([
      this.profiles.getPublicProfile(input.handle, input.slug),
      this.bookingLinks ? this.bookingLinks.resolve(input.slug, input.link) : this.eventTypes.getEventType(nonce.eventTypeId).then(event => event ? {kind:"active" as const,event} : undefined),
    ]);
    if (profile && event?.kind === "expired" && "bookingLink" in event.event && event.event.bookingLink?.kind === "single_use" && event.event.id === nonce.eventTypeId && event.event.bookingLink.id === nonce.linkId) return {kind:"expired"};
    if (!profile || !event || event.kind !== "active" || event.event.status !== "published" || event.event.slug !== input.slug || event.event.id !== nonce.eventTypeId || ("bookingLink" in event.event ? event.event.bookingLink?.id ?? null : null) !== nonce.linkId) return { kind: "not_found" };
    const selectedDuration = intervalDuration(nonce.selectionStartAt, nonce.selectionEndAt);
    if (selectedDuration === undefined) return { kind: "not_found" };
    const payment = this.payments ? selectionPayment(await this.payments.eventPrice(event.event.id), await this.payments.eventTerms(event.event.id), selectedDuration, nonce.selectionStartAt, (await this.payments.settings()).taxEnabled) : undefined;
    return {
      kind: "found",
      selection: {
        nonce: input.nonce,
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

  async confirmPublic(input: { /** Why a shared page chose this person, for the booking's history. */ assignedBecause?: string; clickIds?: ClickIds; embedded?: boolean; redemption?:{code?:string}; handle: string; slug: string; nonce: string; startAt: string; inviteeTimezone: string; name: string; email: string; answers: unknown; guests?: string[]; durationMinutes?: number; attribution?: BookingAttribution; link?: string; locationId?: string; locationInput?: string; cardConsent?: { accepted: boolean; version: string }; billingAddress?: BillingAddress; shownTaxCents?: number; shownPriceCents?:number; shownPaymentCents?:number; shownCurrency?: string }): Promise<BookingConfirmationResult> {
    if (!isIsoInstant(input.startAt)) return { kind: "invalid_answers", issues: [{ field: "startAt", message: "Start time: send the startAt of the chosen time, in UTC and ending in Z." }] };
    if (!isCanonicalIanaTimeZone(input.inviteeTimezone)) return { kind: "invalid_answers", issues: [{ field: "inviteeTimezone", message: "Time zone: send an IANA time zone such as Australia/Brisbane." }] };
    const nonceHash = await hashToken(input.nonce, this.runtime.SESSION_SECRET);
    const nonce = await this.repository.getNonce(nonceHash);
    const now = nowIso();
    if (!nonce) return { kind: "invalid_nonce" };
    if (nonce.expiresAt <= now && !nonce.consumedAt) return { kind: "expired_nonce" };
    const attribution = cleanAttribution(input.attribution);
    const clicks = clickIdsSchema.safeParse(input.clickIds ?? {});
    if (!clicks.success) return { kind: "invalid_answers", issues: [{ field: "clickIds", message: "Click IDs: send them as the advertising link gave them, or leave them out." }] };
    const clickIds = clicks.data;
    const payloadHash = await hashPayload({ ...(Object.keys(clickIds).length ? {clickIds} : {}), ...(input.embedded ? {embedded:true} : {}), ...(input.redemption?{redemption:input.redemption}:{}), ...(input.shownPriceCents===undefined?{}:{shownPriceCents:input.shownPriceCents}), ...(input.shownPaymentCents===undefined?{}:{shownPaymentCents:input.shownPaymentCents}), ...(input.shownCurrency===undefined?{}:{shownCurrency:input.shownCurrency}), ...(input.guests === undefined ? {} : { guests: input.guests }), startAt: input.startAt, inviteeTimezone: input.inviteeTimezone, name: input.name.trim(), email: input.email.trim().toLowerCase(), answers: input.answers, ...(Object.keys(attribution).length ? { attribution } : {}), ...(input.durationMinutes === undefined ? {} : { durationMinutes: input.durationMinutes }), ...(input.locationId === undefined ? {} : { locationId: input.locationId }), ...(input.locationInput === undefined ? {} : { locationInput: input.locationInput }), ...(input.cardConsent === undefined ? {} : { cardConsent: input.cardConsent }), ...(input.billingAddress === undefined ? {} : { billingAddress: input.billingAddress, shownTaxCents: input.shownTaxCents }) });
    const profile = await this.profiles.getPublicProfile(input.handle, input.slug);
    if (!profile) return { kind: "invalid_nonce" };
    const offer = this.bookingLinks ? await this.bookingLinks.resolve(input.slug, input.link) : undefined;
    const originalEvent = offer?.event ?? (!input.link ? await this.eventTypes.getEventType(nonce.eventTypeId) : undefined);
    if (!originalEvent || originalEvent.id !== nonce.eventTypeId || originalEvent.slug !== input.slug || (offer?.event.bookingLink?.id ?? null) !== nonce.linkId) return { kind: "invalid_nonce" };
    if (nonce.consumedAt) {
      if (nonce.payloadHash !== payloadHash) return { kind: "payload_mismatch" };
      const booking = await this.repository.getByConsumedNonce(nonce);
      if (!booking) { const approval=await this.repository.approvals.forNonce(nonce.id); if(approval)return {kind:"approval_required",approval:{url:new URL(`/manage/${await this.approvals.token(input.nonce)}`,this.runtime.APP_URL).toString(),expiresAt:approval.expiresAt}}; }
      if (!booking) return (this.payments ? await paidReplay(this.payments, this.runtime, nonce.id, input.nonce, input.handle, input.slug) : undefined) ?? { kind: "invalid_nonce" };
      return { kind: "replayed", booking: await this.toInitialConfirmation(booking, profile, await this.replayManageToken(nonce.id, input.nonce)) };
    }
    if (nonce.purpose !== "confirm" || nonce.selectionStartAt !== input.startAt || nonce.inviteeTimezone !== input.inviteeTimezone) return { kind: "invalid_nonce" };
    if (offer && offer.kind !== "active") return {kind:"expired_nonce"};
    // Never disclose which identity field differs or consume the selection on mismatch.
    if (input.link && !await this.bookingLinks?.accepts(input.link, input)) return { kind: "invalid_nonce" };
    const phone = phoneReading(profile), details = { name: input.name, email: input.email, answers: input.answers };
    const { event, issue } = resolveBookingLocation(originalEvent, input, phone);
    if (!event) return { kind: "invalid_answers", issues: [...validateInvitee(originalEvent, details, phone).issues ?? [], issue] };
    if (event.status !== "published") return { kind: "slot_invalid" };
    const selectedDuration = intervalDuration(nonce.selectionStartAt, nonce.selectionEndAt);
    if (selectedDuration === undefined) return { kind: "invalid_nonce" };
    const requestedDuration = input.durationMinutes ?? selectedDuration;
    if (resolveEventDuration(event, requestedDuration) === undefined) return { kind: "invalid_duration" };
    if (requestedDuration !== selectedDuration) return { kind: "invalid_nonce" };
    const { invitee, issues } = validateInvitee(event, details, phone);
    if (!invitee) return { kind: "invalid_answers", issues };
    const guestLimit = event.groupCapacity != null ? 0 : await this.repository.guests.limit(event.id);
    const guests = normalizedGuests(input.guests, invitee.email, guestLimit);
    if (!guests) return { kind: "invalid_answers", issues: [{ field: "guests", message: guestLimit ? `Guests: enter up to ${guestLimit} different email addresses, without the invitee's own.` : "Guests: this event takes no guests, so leave them out." }] };
    invitee.guests = guests;
    if (await this.repository.isBlocked(invitee.email)) return await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce) ?? { kind: "blocked" };
    const selection = await this.availability.verifyResolvedPublicSelection(profile, { ...event, ...(offer?.event.bookingLink ? {bookingLink:offer.event.bookingLink} : {}) }, input.startAt, new Date(), undefined, selectedDuration);
    if (selection.kind !== "valid") {
      const replay = await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce);
      if (replay) return replay;
      if (selection.kind === "invalid_duration") return selection;
      if (selection.kind === "calendar_unavailable") return { kind: "calendar_unavailable" };
      const occupiedStart = new Date(Date.parse(input.startAt) - event.beforeBufferMinutes * 60_000).toISOString();
      const occupiedEnd = new Date(Date.parse(nonce.selectionEndAt) + event.afterBufferMinutes * 60_000).toISOString();
      if ((await this.repository.listInternalClaims(event.id, occupiedStart, occupiedEnd)).length) return { kind: "slot_taken" };
      return { kind: "slot_invalid" };
    }
    if (selection.event.id !== event.id || selection.slot.endAt !== nonce.selectionEndAt) return { kind: "slot_invalid" };
    if ((await this.repository.limitExclusions(event.id, profile.timezone, selection.slot.startAt, selection.slot.endAt, invitee.email)).length) return await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce) ?? { kind: "slot_invalid" };
    const bookingId = createId();
    const occurrenceId = createId();
    const manageTokenId = createId();
    const hostDate = hostDateForInstant(selection.slot.startAt, profile.timezone);
    const expiresAt = new Date(Date.parse(selection.slot.startAt) + manageTokenLifetimeMs).toISOString();
    const claimBase = {
      clickIds, embedded: input.embedded ?? false,
      attribution,
      postBookingRedirectUrl: bookingRedirect({ event, selection: { startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone }, invitee, hostName: profile.name, bookingId, attribution }),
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
    // A page that names no currency is one from before there was a choice, and it showed US dollars.
    if (quote && (input.shownCurrency ?? "usd") !== quote.snapshot.currency) return { kind: "payment_terms_changed" };
    const currency = quote?.snapshot.currency ?? "usd";
    let entitlement: import("../payments/entitlement-repository").Redemption|undefined;
    if(input.redemption) {
      if(!this.payments || !quote || quote.saveCard || quote.taxRequired || paymentApproval.required)return {kind:"entitlement_refused",reason:"credit_payment_terms_unsupported",balance:0,currency};
      const credit=await this.payments.entitlements.resolve(event.id,invitee.email,input.redemption.code,quote.snapshot);
      if(credit.kind==='refused')return {kind:"entitlement_refused",reason:credit.reason,balance:credit.balance,currency,...(credit.expiresAt?{expiresAt:credit.expiresAt}:{})};
      if(input.shownPaymentCents!==undefined && input.shownPaymentCents!==credit.dueNowCents || input.shownPriceCents!==undefined && input.shownPriceCents!==quote.snapshot.priceCents)return {kind:"payment_terms_changed"};
      entitlement={id:credit.id,units:credit.units,at:credit.at,freeWindowHours:quote.snapshot.freeWindowHours,discountCents:credit.discountCents};
      quote=credit.dueNowCents>0?{...quote,amountCents:credit.dueNowCents,mode:"payment",snapshot:{...quote.snapshot,priceCents:credit.dueNowCents,dueNowCents:credit.dueNowCents,balanceCents:0,depositCents:0}}:undefined;
    }
    // PAY-003: a fee-bearing event needs the invitee's explicit consent to the stated amounts before anything is held.
    if (quote?.saveCard && !(input.cardConsent?.accepted === true && input.cardConsent.version === cardConsentVersion(quote.snapshot))) return { kind: "card_consent_required" };
    if (quote && this.payments) {
      const priced = quote.taxRequired ? await this.taxedQuote(quote, input.billingAddress, input.shownTaxCents, `event:${event.id}`) : { kind: "ready" as const, quote };
      if (priced.kind !== "ready") return paymentApproval.required && quote.mode==="payment" && priced.kind==="tax_changed" ? {kind:"payment_terms_changed"} : priced;
      // The sums on the page are what the client agrees to: an approval always names them, any other confirmation when it sends them.
      if (!entitlement && quote.mode==="payment" && (paymentApproval.required || input.shownPriceCents!==undefined) && (input.shownPaymentCents!==priced.quote.amountCents || input.shownPriceCents!==priced.quote.snapshot.priceCents))return {kind:"payment_terms_changed"};
      const approvalToken=paymentApproval.required ? await this.approvals.token(input.nonce) : undefined;
      const paid = await beginPaidConfirmation({ repository: this.repository, payments: this.payments, runtime: this.runtime, confirmationEmails: (manageToken, payment) => this.confirmationEmails({ profile, event, invitee, startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone, manageToken, bookingId, calendarRequired: selection.calendarRequired, payment }) },
        { claim: {...claimBase,entitlement}, nonce: input.nonce, handle: input.handle, slug: input.slug, quote: priced.quote, durationMinutes: selectedDuration, consent: quote.saveCard ? { version: cardConsentVersion(quote.snapshot) } : undefined,...(approvalToken?{approval:{windowHours:paymentApproval.windowHours,tokenHash:await hashToken(approvalToken,this.runtime.SESSION_SECRET),url:new URL(`/manage/${approvalToken}`,this.runtime.APP_URL).toString()}}:{}) });
      if(paid.kind==="slot_taken" && entitlement) {
        const credit=await this.payments.entitlements.resolve(event.id,invitee.email,input.redemption?.code,{priceCents:entitlement.discountCents??entitlement.units,currency});
        if(credit.kind==="refused")return {kind:"entitlement_refused",reason:credit.reason,balance:credit.balance,currency,...(credit.expiresAt?{expiresAt:credit.expiresAt}:{})};
      }
      return paid.kind === "slot_taken" || paid.kind === "blocked" ? await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce) ?? paid : paid;
    }
    const manageToken = await this.managedTokenFromNonce(input.nonce);
    const manageTokenHash = await hashToken(manageToken, this.runtime.SESSION_SECRET);
    const emails = askedByInvitee(await this.confirmationEmails({ profile, event, invitee, startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone, manageToken, bookingId, calendarRequired: selection.calendarRequired }), now);
    const claimInput: BookingClaim = {
      ...(input.link ? { offerHostRevision: profile.updatedAt } : {}),
      assignedBecause: input.assignedBecause,
      clickIds,embedded: input.embedded ?? false,
      entitlement,
      attribution,
      postBookingRedirectUrl: bookingRedirect({ event, selection: { startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone }, invitee, hostName: profile.name, bookingId, attribution }),
      bookingId,
      occurrenceId,
      nonceId: nonce.id,
      nonceHash,
      payloadHash,
      manageTokenId,
      manageTokenHash,
      manageTokenExpiresAt: expiresAt,
      event,
      invitee,
      selection: { startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone },
      hostTimezone: profile.timezone,
      hostDate,
      occupiedStartAt: new Date(Date.parse(selection.slot.startAt) - event.beforeBufferMinutes * 60_000).toISOString(),
      occupiedEndAt: new Date(Date.parse(selection.slot.endAt) + event.afterBufferMinutes * 60_000).toISOString(),
      now,
      calendarPayload: selection.calendarRequired !== false ? { bookingId, occurrenceId, icalUid: `dial-${bookingId}@dial`, eventTitle: event.title, startAt: selection.slot.startAt, endAt: selection.slot.endAt, hostTimezone: profile.timezone, lockedTimezone: event.bookingPolicy?.lockedTimezone, invitee: { name: invitee.name, email: invitee.email }, location: event.locationValue, locationType: event.locationType } : undefined,
      emails,
    };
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
        const credit=await this.payments!.entitlements.resolve(event.id,invitee.email,input.redemption?.code,{priceCents:entitlement.units,currency});
        if(credit.kind==='refused')return {kind:'entitlement_refused',reason:credit.reason,balance:credit.balance,currency,...(credit.expiresAt?{expiresAt:credit.expiresAt}:{})};
      }
      return await this.confirmationReplay(nonceHash, payloadHash, profile, input.nonce) ?? { kind: claim };
    }
    const booking = await this.repository.getById(bookingId);
    return booking ? { kind: "created", booking: await this.toInitialConfirmation(booking, profile, manageToken) } : { kind: "slot_taken" };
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

  async getManageBooking(token: string) {
    const result = await this.repository.findManageToken(await hashToken(token, this.runtime.SESSION_SECRET), nowIso());
    if (!result) { const approval=await this.repository.approvals.byToken(await hashToken(token,this.runtime.SESSION_SECRET)); return approval ? this.approvals.confirmation(approval,token) : {kind:"not_found" as const}; }
    if (result.status !== "active") return { kind: "expired" as const };
    const profile = await this.profiles.getProfile(result.booking);
    if (!profile) return { kind: "not_found" as const };
    return { kind: "found" as const, booking: await this.toConfirmation(result.booking, profile, token) };
  }

  async getRescheduleAvailability(token: string, week?: string, inviteeTimezone?: string, durationMinutes?: number) {
    const access = await this.repository.findManageToken(await hashToken(token, this.runtime.SESSION_SECRET), nowIso());
    if (!access) return { kind: "not_found" as const };
    if (access.status !== "active") return { kind: "expired" as const };
    if (access.booking.changePolicy?.rescheduleReason) return { kind: "policy_blocked" as const, reason: access.booking.changePolicy.rescheduleReason };
    if (access.booking.state === "cancelled" || (Date.parse(access.booking.occurrence.startAt) <= Date.now() && !openRequest(access.booking))) return { kind: "policy_blocked" as const };
    if (!access.booking.eventTypeId) return { kind: "not_found" as const };
    const event = await this.movableEvent(access.booking);
    if (!event) return { kind: "not_found" as const };
    if (resolveEventDuration(event, durationMinutes ?? access.booking.durationMinutes, access.booking.durationMinutes) === undefined) return { kind: "invalid_duration" as const };
    const availability = await this.availability.listRescheduleWeek(access.booking.eventTypeId, access.booking.id, week, inviteeTimezone, new Date(), durationMinutes, access.booking.durationMinutes);
    if (availability && "kind" in availability) return availability;
    return availability ? { kind: "found" as const, availability: { ...availability, durationOptionsMinutes: event.durationOptionsMinutes } } : { kind: "not_found" as const };
  }

  /** The event a client moves this booking within, offering the lengths its agreed price covers (EVENT-011, PAY-001). */
  private async movableEvent(booking: BookingRecord) {
    if (!booking.eventTypeId) return undefined;
    const event = await this.bookingLinks?.resolveForBooking(booking.id) ?? await this.eventTypes.getEventType(booking.eventTypeId);
    if (!event || !this.payments) return event;
    return { ...event, durationOptionsMinutes: await this.payments.coveredDurations({ id: booking.id, eventTypeId: booking.eventTypeId, durationMinutes: booking.durationMinutes }, eventDurationOptions(event)) };
  }

  /** A receipt URL is bound to the public host and event route, not just its capability. */
  async getPublicConfirmation(input: { handle: string; slug: string; token: string }) {
    const result = await this.repository.findManageToken(await hashToken(input.token, this.runtime.SESSION_SECRET), nowIso());
    if (!result) return { kind: "not_found" as const };
    if (result.status !== "active") return { kind: "expired" as const };
    const profile = await this.profiles.getPublicProfile(input.handle);
    if (!profile || result.booking.eventSlug !== input.slug || result.booking.person && result.booking.person.id !== profile.id) return { kind: "not_found" as const };
    return { kind: "found" as const, booking: await this.toConfirmation(result.booking, profile, input.token) };
  }

  recoverOperatorCreation(input: OperatorCreationPayload) {
    return recoverOperatorBooking({ repository: this.repository, runtime: this.runtime }, input);
  }

  createForOperator(input: OperatorCreationPayload, delegation?: BookingDelegation): Promise<OperatorBookingCreateResult> {
    return createOperatorBooking({ repository: this.repository, availability: this.availability, runtime: this.runtime, confirmationEmails: (email) => this.confirmationEmails(email) }, input, delegation);
  }

  /** The booking a request named by its message already made, so that the message is not booked twice. */
  madeFromMessage(message: BookingMessage) { return this.repository.madeFromMessage(message); }

  /** A search that reads as a phone number also finds the number, however the customer wrote it. */
  private async searched<T extends { query?: string }>(filters: T): Promise<T & { phone?: string }> {
    if (!filters.query) return filters;
    const profile = await this.profiles.getProfile();
    return { ...filters, phone: profile && normalizePhoneNumber(filters.query, phoneReading(profile)) };
  }

  async listForOperator(filters: Parameters<BookingsRepository["listForOperator"]>[0]) {
    return this.repository.listForOperator(await this.searched(filters), nowIso());
  }

  async exportForOperator(filters: Parameters<BookingsRepository["exportForOperator"]>[0]) {
    return this.repository.exportForOperator(await this.searched(filters), nowIso());
  }

  async listForOperatorWithCount(filters: Parameters<BookingsRepository["listForOperator"]>[0]) {
    const now = nowIso(), wanted = await this.searched(filters);
    const [bookings, totalCount] = await Promise.all([
      this.repository.listForOperator(wanted, now),
      this.repository.countForOperator(wanted, now),
    ]);
    return { bookings, totalCount };
  }

  /** The operator record adds PAY-003's terms, consent and money movements to the booking. */
  async getForOperator(id: string) {
    const booking = await this.repository.getById(id);
    const money = booking && this.payments ? await this.payments.money.bookingMoney(id, booking.payment) : undefined;
    return booking && money ? { ...booking, money } : booking;
  }

  async requestReschedule(id: string, operatorId: string, input: RescheduleRequestInput) {
    const booking = await this.repository.getById(id), profile = await this.profiles.getProfile(booking);
    if (!booking || !profile) return { kind: "not_found" as const };
    if (noAddress(booking.inviteeEmail)) return { kind: "no_address" as const };
    if (!booking.eventTypeId || booking.state === "cancelled" || booking.occurrence.startAt <= nowIso()) return { kind: "not_available" as const };
    if (booking.changePolicy?.rescheduleReason === "times_agreed_with_host") return { kind: "times_agreed_with_host" as const };
    const storedManageUrl = await this.repository.storedManageUrl(id);
    const token = storedManageUrl ? undefined : createOpaqueToken();
    const manageUrl = storedManageUrl ?? new URL(`/manage/${token}`,this.runtime.APP_URL).toString();
    const capability = token ? {id:createId(),hash:await hashToken(token,this.runtime.SESSION_SECRET),expiresAt:new Date(Date.parse(booking.occurrence.startAt)+manageTokenLifetimeMs).toISOString()} : undefined;
    const result = await this.repository.requests.begin(booking,operatorId,input,requestEmail(booking,profile.name,manageUrl,input.message),nowIso(),capability);
    return result === "created" ? { kind: "created" as const, booking: await this.repository.getById(id) } : { kind: result };
  }

  /** For a visit that is off but not yet moved: nobody is reminded of its present time. The booking and its hour stay. */
  async restReminders(id: string, occurrenceId: string, rest: boolean) {
    await this.repository.restReminders(id, occurrenceId, rest, nowIso());
    return this.getForOperator(id);
  }

  async processRescheduleRequest(id: string, now = new Date()) {
    const booking = await this.repository.getById(id), profile = await this.profiles.getProfile(booking);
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

  /** A delegated cancellation cannot enter refund or invoice processing: its guard refuses a booking with money.
   * It tells the invitee and hosts as an operator's own cancellation does, unless the grant is silent. */
  async cancelDelegated(booking: BookingRecord, grant: BookingDelegation, reason?: string) {
    const profile = await this.profiles.getProfile(booking);
    if (!profile) return undefined;
    const now = nowIso(), link = grant.silent ? undefined : await this.unsentLink(booking, now);
    const emails = grant.silent ? [] : await this.changeEmails(profile, booking, "booking_cancelled", reason, { actor: "an operator", manageUrl: link?.manageUrl });
    return this.repository.cancel(booking, { type: "system", id: "agent:" + grant.operationId }, reason, now, emails, [], grant, link);
  }

  /** The private link for a cancellation's mail when no mail has carried one, as after a booking made without mail. */
  private async unsentLink(booking: BookingRecord, now: string) {
    return booking.state === "cancelled" || await this.repository.storedManageUrl(booking.id) ? undefined : firstManageLink(this.runtime, booking.occurrence.startAt, now);
  }

  /** An operator cancels from the booking record; everything paid is refunded unless they chose less, with a reason. */
  async cancelForOperator(id: string, operatorId: string, reason?: string, refund?: { amountCents: number; reason: string }) {
    const booking = await this.repository.getById(id);
    const profile = await this.profiles.getProfile(booking);
    if (!booking || !profile) return { kind: "not_found" as const };
    return this.cancelForHost(booking, profile, { by: { cause: "operator", operatorId, ...(refund ? { refund } : {}) }, actor: { type: "operator", id: operatorId }, reason: reason?.trim() || undefined, mailActor: "an operator", now: nowIso(), inviteeMailOnly: Boolean(booking.imported) });
  }

  /** PAY-003 (D4): every host-side cancellation refunds what was captured (in full unless an operator chose less),
   * charges no fee and voids any open balance or invoice, all committed with the cancellation that wins. */
  private async cancelForHost(booking: BookingRecord, profile: ProfileRecord, input: { by: HostCancellation; actor: Parameters<BookingsRepository["cancel"]>[1]; reason?: string; mailActor: string; now: string; inviteeMailOnly?: boolean }) {
    const plan = booking.state === "cancelled" ? undefined : await this.payments?.money.hostCancellationPlan(booking.id, input.now, input.by, cancelledAt(booking.id, input.now));
    if (plan && "kind" in plan) return plan;
    const link = await this.unsentLink(booking, input.now);
    const emails = await this.changeEmails(profile, booking, "booking_cancelled", input.reason, { actor: input.mailActor, manageUrl: link?.manageUrl, money: await this.cancellationMoney(booking, plan) });
    const cancelled = await this.repository.cancel(booking, input.actor, input.reason, input.now, input.inviteeMailOnly ? emails.filter(email => email.recipientRole === "invitee") : emails, plan?.statements, undefined, link);
    if (cancelled?.state === "cancelled") await this.payments?.money.afterCancellation(booking.id);
    return cancelled ? { kind: "cancelled" as const, booking: cancelled } : { kind: "not_found" as const };
  }

  /** Release an imported booking the source already cancelled: frees its time and buffers and records
   * the operator and reason in history, but sends no email, because the source already told the invitee. */
  async releaseImported(id: string, operatorId: string, reason: string, delegation?: Pick<BookingDelegation, "operationId">) {
    const booking = await this.repository.getById(id);
    if (!booking || !booking.imported) return undefined;
    return this.repository.cancel(booking, delegation ? { type: "system", id: `agent:${delegation.operationId}` } : { type: "operator", id: operatorId }, reason, nowIso(), []);
  }

  /** Take over the time the source already moved an imported booking to, without a second notice. */
  async followImported(id: string, to: { startAt: string; endAt: string }, reason: string, delegation: Pick<BookingDelegation, "operationId">) {
    const booking = await this.repository.getById(id);
    return Boolean(booking) && this.repository.moveToSourceTime(booking!, to, ["system", `agent:${delegation.operationId}`], reason, nowIso());
  }

  /** `toEventTypeId` gives the booking to the person whose event that is: the slot is checked and claimed in their
   * calendar, and the booking keeps its id, answers, history and manage link. */
  async rescheduleForOperator(input: OperatorMove, delegation?: BookingDelegation & { booking: BookingRecord }) {
    const plan = await this.planMove(input, delegation);
    if (plan.kind !== "ready") return plan;
    const { booking, selection, change } = plan, now = nowIso();
    const note = [change.handover && `From ${change.handover.from} to ${selection.profile.name}.`, input.belowNotice && belowNoticeNote(selection.event, selection.slot.startAt, now), selection.beside && besideNote()].filter(Boolean).join(" ");
    // An unsent capability has only a hash (for example after move-in). Issue its
    // first deliverable replacement together with the occurrence, never before it.
    const previousTokenId = delegation?.silent ? undefined : await this.repository.getActiveManageTokenId(booking.id);
    const storedManageUrl = delegation?.silent ? undefined : await this.repository.storedManageUrl(booking.id);
    const token = delegation?.silent || storedManageUrl ? undefined : createOpaqueToken();
    const manageCapability = token ? { previousTokenId, id: createId(), hash: await hashToken(token, this.runtime.SESSION_SECRET) } : undefined;
    const manageUrl = token ? new URL(`/manage/${token}`, this.runtime.APP_URL).toString() : storedManageUrl ?? undefined;
    const outcome = await this.repository.rescheduleForOperator({
      manageCapability, delegation,
      booking,
      operatorId: input.operatorId,
      reason: [note, input.reason?.trim()].filter(Boolean).join(" ") || undefined,
      handover: change.handover?.event,
      besideAnother: input.besideAnother,
      selection: { startAt: selection.slot.startAt, endAt: selection.slot.endAt, inviteeTimezone: input.inviteeTimezone },
      hostDate: hostDateForInstant(selection.slot.startAt, selection.profile.timezone),
      hostTimezone: selection.profile.timezone,
      occupiedStartAt: new Date(Date.parse(selection.slot.startAt) - selection.event.beforeBufferMinutes * 60_000).toISOString(),
      occupiedEndAt: new Date(Date.parse(selection.slot.endAt) + selection.event.afterBufferMinutes * 60_000).toISOString(),
      now,
      calendarPayload: selection.calendarRequired !== false ? { bookingId: booking.id, icalUid: booking.icalUid, eventTitle: selection.event.title, startAt: selection.slot.startAt, endAt: selection.slot.endAt, hostTimezone: selection.profile.timezone, lockedTimezone: booking.lockedTimezone, invitee: { name: booking.inviteeName, email: booking.inviteeEmail }, location: booking.locationValue, locationType: booking.locationType } : undefined,
      emails: delegation?.silent ? [] : await this.changeEmails(selection.profile, booking, "booking_changed", input.reason, { ...change, manageUrl }),
    });
    if (outcome === "slot_taken") return { kind: "slot_taken" as const };
    const updated = await this.repository.getById(booking.id);
    return updated ? { kind: "rescheduled" as const, booking: updated } : { kind: "slot_taken" as const };
  }

  /** Every check a move meets before its new time is claimed. It writes nothing. */
  private async planMove(input: OperatorMove, delegation?: BookingDelegation & { booking: BookingRecord }) {
    if (!isIsoInstant(input.startAt) || !isCanonicalIanaTimeZone(input.inviteeTimezone)) return { kind: "invalid_timezone" as const };
    const booking = delegation?.booking ?? await this.repository.getById(input.id);
    if (!booking || !booking.eventTypeId) return { kind: "not_found" as const };
    const selection = await this.availability.verifyOperatorSelection(input.toEventTypeId ?? booking.eventTypeId, input.startAt, { overrideNoticeAndHorizon: input.overridePublishedAvailability, belowNotice: input.belowNotice, besideAnother: input.besideAnother, agreed: !delegation || delegation.agreed, overridePublishedAvailability: input.overridePublishedAvailability }, new Date(), booking.id, input.durationMinutes, booking.durationMinutes);
    if (selection.kind !== "valid") return selection;
    const from = input.toEventTypeId ? await this.profiles.getProfile(booking) : undefined;
    const handover = input.toEventTypeId ? placeAfterHandover(selection.event, booking) : undefined;
    if (input.toEventTypeId && (!from || !handover)) return { kind: "location_differs" as const };
    if (owesCalendarEntry(booking) && selection.calendarRequired === false) return { kind: "calendar_unavailable" as const };
    if (delegation && (input.overridePublishedAvailability || selection.calendarRequired !== false ||
      booking.calendarState !== "not_required")) return { kind: "calendar_unavailable" as const };
    return { kind: "ready" as const, booking, selection, change: { actor: "an operator", newStartAt: selection.slot.startAt, newEndAt: selection.slot.endAt, newInviteeTimezone: input.inviteeTimezone, calendarRequired: selection.calendarRequired, ...(from && handover ? { handover: { from: from.name, event: handover } } : {}) } };
  }

  /** The mail an agent's booking would send, after the checks that booking meets. The three drafts write nothing. */
  async draftCreation(input: OperatorCreationPayload, delegation: BookingDelegation) {
    const plan = await planOperatorBooking({ repository: this.repository, availability: this.availability }, input, delegation);
    if (plan.kind !== "ready") return plan;
    const { selection: { profile, slot: { startAt, endAt }, calendarRequired }, event, invitee } = plan, { inviteeTimezone } = input;
    const visit = { eventTypeId: event.id, eventTitle: event.title, inviteeName: invitee.name, hostName: profile.name, inviteeTimezone, hostTimezone: profile.timezone,
      lockedTimezone: event.bookingPolicy?.lockedTimezone ?? null, startAt, endAt, locationType: event.locationType, locationLabel: event.locationLabel, locationValue: event.locationValue, meetingUrl: null };
    const answers = event.questions.flatMap(({ key, label }) => key && invitee.answers[key] !== undefined ? [{ key, label, value: invitee.answers[key] }] : []);
    if (invitee.phone) answers.push({ key: deskPhone.key, label: deskPhone.label, value: invitee.phone });
    const emails = await this.confirmationEmails({ profile, event, invitee, startAt, endAt, inviteeTimezone, browserTimezone: null, manageToken: draftToken, bookingId: draftToken, calendarRequired });
    return { kind: "ready" as const, draft: { emails, visit, answers, bookingId: null, manageUrl: this.draftManageUrl() }, beside: plan.selection.beside };
  }

  async draftMove(input: OperatorMove, delegation: BookingDelegation & { booking: BookingRecord }) {
    const plan = await this.planMove(input, delegation);
    if (plan.kind !== "ready") return plan;
    const { booking, selection: { profile, slot }, change } = plan, manageUrl = this.draftManageUrl(), to = change.handover?.event;
    const visit = { ...visitOf(booking, profile), ...slot, inviteeTimezone: input.inviteeTimezone, ...(to ? { eventTypeId: to.id, eventTitle: to.title, hostTimezone: profile.timezone,
      locationType: to.locationType, locationLabel: to.locationLabel, locationValue: to.locationValue } : {}) };
    return { kind: "ready" as const, draft: { emails: await this.changeEmails(profile, booking, "booking_changed", input.reason, { ...change, manageUrl }), visit, answers: booking.answers, bookingId: booking.id, manageUrl }, beside: plan.selection.beside };
  }

  async draftCancellation(booking: BookingRecord, reason?: string): Promise<BookingMailDraft | undefined> {
    const profile = await this.profiles.getProfile(booking);
    return profile && { emails: await this.changeEmails(profile, booking, "booking_cancelled", reason, { actor: "an operator" }), visit: visitOf(booking, profile), answers: booking.answers, bookingId: booking.id, manageUrl: this.draftManageUrl() };
  }

  private draftManageUrl() { return new URL(`/manage/${draftToken}`, this.runtime.APP_URL).toString(); }

  async markAttendance(id: string, operatorId: string, status: "attended" | "no_show", note: string, delegation?: BookingDelegation & { booking: BookingRecord }) {
    const booking = delegation?.booking ?? await this.repository.getById(id);
    if (!booking) return { kind: "not_found" as const };
    if (Date.parse(booking.occurrence.endAt) > Date.now()) return { kind: "not_ended" as const };
    const marked = await this.repository.markAttendance(booking, operatorId, status, note, nowIso(), delegation);
    if (!marked) return { kind: "not_found" as const };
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
    const profile = await this.profiles.getProfile(booking);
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
    if (!money.payment && !money.consent && invoice) return { amount: formatMoney(money.ledger.paidCents, money.ledger.currency), reference: invoice.invoiceNumber ?? invoice.invoiceId ?? "", kind: "payment" as const, notes };
    return { amount: formatMoney(money.payment?.amountCents ?? 0, money.ledger.currency), reference: money.payment?.checkoutSessionId ?? "", kind: money.payment?.kind ?? "setup" as const, notes };
  }

  async getCalendarFile(token: string) {
    const result = await this.repository.findManageToken(await hashToken(token, this.runtime.SESSION_SECRET), nowIso());
    if (!result) return { kind: "not_found" as const };
    if (result.status !== "active") return { kind: "expired" as const };
    return { kind: "found" as const, ics: bookingIcs(result.booking) };
  }

  async contactHost(token: string, idempotencyKey: string, message?: string) {
    const access = await this.repository.findManageToken(await hashToken(token, this.runtime.SESSION_SECRET), nowIso());
    if (!access) return { kind: "not_found" as const };
    if (access.status !== "active") return { kind: "expired" as const };
    if (this.runtime.MAIL_PROVIDER === "rer" && !suppressesMail(this.runtime)) return { kind: "contact_unavailable" as const };
    await this.repository.contactHost(access.booking, idempotencyKey, message?.trim(), nowIso());
    return { kind: "sent" as const };
  }

  /** `tool` is the credential that acts through the public API. The invitee's terms still decide the money (API-003). */
  async cancelByManageToken(token: string, reason?: string, tool?: BookingTool) {
    const result = await this.repository.findManageToken(await hashToken(token, this.runtime.SESSION_SECRET), nowIso());
    if (!result) return { kind: "not_found" as const };
    if (result.status !== "active") return { kind: "expired" as const };
    if (result.booking.state !== "cancelled" && result.booking.changePolicy?.cancellationReason) return { kind: "policy_blocked" as const, reason: result.booking.changePolicy.cancellationReason };
    if (result.booking.state !== "cancelled" && (Date.parse(result.booking.occurrence.startAt) <= Date.now() && !openRequest(result.booking))) return { kind: "policy_blocked" as const };
    const profile = await this.profiles.getProfile(result.booking);
    if (!profile) return { kind: "not_found" as const };
    // PAY-003: the policy's refund or fee is decided at the cancellation time and its pending movements commit with
    // the cancellation that wins; a repeated cancel finds the booking cancelled and moves no more money.
    const now = nowIso();
    const plan = result.booking.state === "cancelled" ? undefined : await this.payments?.money.inviteeCancellationPlan(result.booking.id, result.booking.occurrence.startAt, now, cancelledAt(result.booking.id, now));
    const manageUrl = await this.repository.storedManageUrl(result.booking.id) ? undefined : new URL(`/manage/${token}`, this.runtime.APP_URL).toString();
    const emails = await this.changeEmails(profile, result.booking, "booking_cancelled", reason, { ...changedBy(profile, tool), manageUrl, money: await this.cancellationMoney(result.booking, plan) });
    const booking = await this.repository.cancel(result.booking, tool ? { type: "system", id: toolActorId(tool), inviteeTerms: true } : { type: "invitee" }, reason?.trim() || undefined, now, tool ? emails : askedByInvitee(emails, now), plan?.statements);
    if (booking && booking.state !== "cancelled") return { kind: "policy_blocked" as const, reason: booking.changePolicy?.cancellationReason ?? "cancellation_cutoff" };
    if (booking && plan?.statements.length) await this.payments?.money.afterCancellation(booking.id);
    return booking ? { kind: "cancelled" as const, booking: await this.toConfirmation(booking, profile, token) } : { kind: "not_found" as const };
  }

  async issueRescheduleSelection(token: string, startAt: string, inviteeTimezone: string, durationMinutes?: number): Promise<BookingSelectionResult | { kind: "expired" }> {
    if (!isIsoInstant(startAt) || !isCanonicalIanaTimeZone(inviteeTimezone)) return { kind: "invalid_timezone" };
    const access = await this.repository.findManageToken(await hashToken(token, this.runtime.SESSION_SECRET), nowIso());
    if (!access) return { kind: "not_found" };
    if (access.status !== "active") return { kind: "expired" };
    if (access.booking.changePolicy?.rescheduleReason) return { kind: "policy_blocked", reason: access.booking.changePolicy.rescheduleReason };
    if ((Date.parse(access.booking.occurrence.startAt) <= Date.now() && !openRequest(access.booking))) return { kind: "policy_blocked" };
    const [profile, event] = await Promise.all([this.profiles.getProfile(access.booking), this.movableEvent(access.booking)]);
    if (!profile || !event || event.status !== "published") return { kind: "slot_invalid" };
    if (openRequest(access.booking) && durationMinutes !== undefined && durationMinutes !== access.booking.durationMinutes) return {kind:"invalid_duration"};
    if (resolveEventDuration(event, durationMinutes ?? access.booking.durationMinutes, access.booking.durationMinutes) === undefined) return { kind: "invalid_duration" };
    const verified = await this.availability.verifyManagedSelection(event.id, access.booking.id, startAt, new Date(), durationMinutes, access.booking.durationMinutes);
    if (verified.kind !== "valid") return verified;
    const rawNonce = createOpaqueToken();
    const now = nowIso();
    const expiresAt = new Date(Date.now() + nonceLifetimeMs).toISOString();
    await this.repository.createNonce({ nonceHash: await hashToken(rawNonce, this.runtime.SESSION_SECRET), purpose: "reschedule", eventTypeId: event.id, bookingId: access.booking.id, selection: { startAt: verified.slot.startAt, endAt: verified.slot.endAt, inviteeTimezone }, expiresAt, now });
    return { kind: "issued", nonce: { nonce: rawNonce, expiresAt, selection: { startAt: verified.slot.startAt, endAt: verified.slot.endAt, inviteeTimezone } } };
  }

  async rescheduleByManageToken(input: { token: string; nonce: string; startAt: string; inviteeTimezone: string; reason?: string; durationMinutes?: number }, tool?: BookingTool) {
    if (!isIsoInstant(input.startAt) || !isCanonicalIanaTimeZone(input.inviteeTimezone)) return { kind: "invalid_nonce" as const };
    const access = await this.repository.findManageToken(await hashToken(input.token, this.runtime.SESSION_SECRET), nowIso());
    if (!access) return { kind: "not_found" as const };
    if (access.status !== "active") return { kind: "expired" as const };
    const nonceHash = await hashToken(input.nonce, this.runtime.SESSION_SECRET);
    const nonce = await this.repository.getNonce(nonceHash);
    const now = nowIso();
    if (!nonce?.consumedAt) {
    if (access.booking.changePolicy?.rescheduleReason) return { kind: "policy_blocked" as const, reason: access.booking.changePolicy.rescheduleReason };
    if ((Date.parse(access.booking.occurrence.startAt) <= Date.now() && !openRequest(access.booking))) return { kind: "policy_blocked" as const };
    }
    if (!nonce) return { kind: "invalid_nonce" as const };
    if (nonce.purpose !== "reschedule" || nonce.bookingId !== access.booking.id || nonce.selectionStartAt !== input.startAt || nonce.inviteeTimezone !== input.inviteeTimezone) return { kind: "invalid_nonce" as const };
    if (nonce.expiresAt <= now && !nonce.consumedAt) return { kind: "expired_nonce" as const };
    const payloadHash = await hashPayload({ startAt: input.startAt, inviteeTimezone: input.inviteeTimezone, name: "", email: "", answers: { reason: input.reason?.trim() ?? "" }, ...(input.durationMinutes === undefined ? {} : { durationMinutes: input.durationMinutes }) });
    const profile = await this.profiles.getProfile(access.booking);
    if (!profile) return { kind: "not_found" as const };
    if (nonce.consumedAt) {
      if (nonce.payloadHash !== payloadHash) return { kind: "payload_mismatch" as const };
      const booking = await this.repository.getByConsumedNonce(nonce);
      return booking ? { kind: "replayed" as const, booking: await this.toConfirmation(booking, profile, input.token) } : { kind: "invalid_nonce" as const };
    }
    const event = await this.movableEvent(access.booking);
    if (!event || event.status !== "published") return { kind: "slot_invalid" as const };
    const selectedDuration = intervalDuration(nonce.selectionStartAt, nonce.selectionEndAt);
    if (selectedDuration === undefined || (openRequest(access.booking) && selectedDuration !== access.booking.durationMinutes)) return { kind: "invalid_nonce" as const };
    const requestedDuration = input.durationMinutes ?? selectedDuration;
    if (resolveEventDuration(event, requestedDuration, access.booking.durationMinutes) === undefined) return { kind: "invalid_duration" as const };
    if (requestedDuration !== selectedDuration) return { kind: "invalid_nonce" as const };
    const verified = await this.availability.verifyManagedSelection(event.id, access.booking.id, input.startAt, new Date(), selectedDuration, access.booking.durationMinutes);
    if (verified.kind === "invalid_duration") return verified;
    if (verified.kind !== "valid" || verified.slot.endAt !== nonce.selectionEndAt) return verified.kind === "calendar_unavailable" ? { kind: "calendar_unavailable" as const } : { kind: "slot_invalid" as const };
    if (owesCalendarEntry(access.booking) && verified.calendarRequired === false) return { kind: "calendar_unavailable" as const };
    const emails = await this.changeEmails(profile, access.booking, "booking_changed", input.reason, { ...changedBy(profile, tool), newStartAt: verified.slot.startAt, newEndAt: verified.slot.endAt, newInviteeTimezone: input.inviteeTimezone, manageUrl: new URL(`/manage/${input.token}`, this.runtime.APP_URL).toString(), calendarRequired: verified.calendarRequired });
    const outcome = await this.repository.reschedule({
      booking: access.booking, nonceId: nonce.id, nonceHash, payloadHash, reason: input.reason?.trim() || undefined,
      selection: { startAt: verified.slot.startAt, endAt: verified.slot.endAt, inviteeTimezone: input.inviteeTimezone },
      hostDate: hostDateForInstant(verified.slot.startAt, profile.timezone),
      hostTimezone: profile.timezone,
      occupiedStartAt: new Date(Date.parse(verified.slot.startAt) - event.beforeBufferMinutes * 60_000).toISOString(),
      occupiedEndAt: new Date(Date.parse(verified.slot.endAt) + event.afterBufferMinutes * 60_000).toISOString(),
      now,
      calendarPayload: verified.calendarRequired !== false ? { bookingId: access.booking.id, icalUid: access.booking.icalUid, eventTitle: event.title, startAt: verified.slot.startAt, endAt: verified.slot.endAt, hostTimezone: profile.timezone, lockedTimezone: access.booking.lockedTimezone, invitee: { name: access.booking.inviteeName, email: access.booking.inviteeEmail }, location: access.booking.locationValue, locationType: access.booking.locationType } : undefined,
      emails: tool ? emails : askedByInvitee(emails, now), tool,
    });
    if (outcome === "slot_taken") {
      const current = await this.repository.getById(access.booking.id);
      if (current?.changePolicy?.rescheduleReason) return { kind: "policy_blocked" as const, reason: current.changePolicy.rescheduleReason };
      return { kind: "slot_taken" as const };
    }
    const booking = await this.repository.getById(access.booking.id);
    return booking ? { kind: "rescheduled" as const, booking: await this.toConfirmation(booking, profile, input.token) } : { kind: "slot_taken" as const };
  }

  private async confirmationReplay(nonceHash: string, payloadHash: string, profile: ProfileRecord, nonce: string) {
    const consumed = await this.repository.getNonce(nonceHash);
    if (!consumed?.consumedAt || consumed.payloadHash !== payloadHash) return undefined;
    const stored = await this.repository.getByConsumedNonce(consumed);
    return stored ? { kind: "replayed" as const, booking: await this.toInitialConfirmation(stored, profile, await this.replayManageToken(consumed.id, nonce)) } : undefined;
  }

  private async toInitialConfirmation(booking: BookingRecord, profile: ProfileRecord, token: string): Promise<BookingConfirmation> {
    return { ...await this.toConfirmation(booking, profile, token), bookingReference: booking.id, ...(booking.postBookingRedirectUrl ? { postBookingRedirectUrl: booking.postBookingRedirectUrl } : {}) };
  }

  private async toConfirmation(booking: BookingRecord, profile: ProfileRecord, manageToken: string): Promise<BookingConfirmation> {
    const money = this.payments ? await this.payments.money.bookingMoney(booking.id, booking.payment) : undefined;
    const payment = paymentSummary(money, booking.occurrence.startAt, booking.state !== "cancelled", nowIso(), money && this.payments ? (await this.payments.settings({ bookingId: booking.id })).effectiveBusinessName : "");
    const locationValue = booking.locationType === "google_meet" ? booking.meetingUrl ?? undefined : booking.locationValue;
    const locationState = locationValue ? "ready" as const : "pending" as const;
    const manageUrl = new URL(`/manage/${manageToken}`, this.runtime.APP_URL).toString();
    return {
      bookingReference: booking.id,
      guests: await this.repository.guests.list(booking.id), guestLimit: await this.repository.guests.bookingLimit(booking.id),
      ...(booking.rescheduleRequest ? { rescheduleRequest: booking.rescheduleRequest } : {}),
      ...(booking.lockedTimezone ? { lockedTimezone: booking.lockedTimezone, browserTimezone: booking.browserTimezone ?? null } : {}),
      ...(booking.changePolicy ? { changePolicy: booking.changePolicy } : {}),
      event: { eventTitle: booking.eventTitle, durationMinutes: booking.durationMinutes },
      host: { name: profile.name, timezone: booking.hostTimezone, avatarKey: profile.avatarKey },
      occurrence: { startAt: booking.occurrence.startAt, endAt: booking.occurrence.endAt },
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

  private async confirmationEmails(input: { profile: ProfileRecord; event: EventTypeRecord; invitee: { name: string; email: string; answers: Record<string, string | string[]>; guests?: string[] }; startAt: string; endAt: string; inviteeTimezone: string; browserTimezone?: string | null; manageToken: string; bookingId: string; calendarRequired?: boolean; payment?: PaymentMailLines }): Promise<BookingEmail[]> {
    const { profile, event, invitee, startAt, endAt, inviteeTimezone, manageToken, bookingId } = input;
    const languageConfiguration = await this.confirmationLanguages.read(event.id);
    if (!languageConfiguration) throw new Error("Event disappeared before confirmation content was queued.");
    const { confirmationLanguage } = languageConfiguration;
    const manageUrl = new URL(`/manage/${manageToken}`, this.runtime.APP_URL).toString();
    const location = event.locationType === "google_meet" ? "Google Meet link pending" : event.locationValue;
    const answerDetails = event.questions.flatMap((question) => {
      const answer = question.key ? invitee.answers[question.key] : undefined;
      return answer === undefined ? [] : [{ label: question.label, value: Array.isArray(answer) ? answer.join(", ") : answer }];
    });
    // Managed mail carries the private Add to calendar link in both mail parts;
    // its relay does not accept attachments. Direct providers also carry the file.
    const calendarFile = this.runtime.MAIL_PROVIDER === "rer" ? {} : { attachments: [{ filename: "booking.ics", contentBase64: base64(initialBookingIcs({ bookingId, lockedTimezone: event.bookingPolicy?.lockedTimezone ?? undefined, eventTitle: event.title, startAt, endAt, location, createdAt: nowIso() })), contentType: "text/calendar" }] };
    const operators = await this.repository.listOperatorRecipients();
    const details = {
      hostName: profile.name, eventTitle: event.title, startAt, endAt, durationMinutes: (Date.parse(endAt) - Date.parse(startAt)) / 60_000,
      lockedTimezone: event.bookingPolicy?.lockedTimezone ?? undefined, browserTimezone: input.browserTimezone === undefined ? inviteeTimezone : input.browserTimezone,
      inviteeTimezone, hostTimezone: profile.timezone, locationType: event.locationType, locationLabel: event.locationLabel,
      locationValue: event.locationValue, calendarState: input.calendarRequired === false ? "not_required" : "pending",
      inviteeName: invitee.name, inviteeEmail: invitee.email, answers: answerDetails,
      ...(input.payment ? { payment: input.payment() } : {}),
    };
    return this.withPerson([
      { to: invitee.email, recipientRole: "invitee", messageKind: "confirmation", confirmationLanguage, manageUrl, subject: `${confirmationLanguage === "es" ? spanishConfirmation.subject : "Confirmed"}: ${event.title}`, ...bookingConfirmationMail({ ...details, ...(input.payment ? { payment: input.payment(confirmationLanguage) } : {}), confirmationLanguage, recipientRole: "invitee", manageUrl }), ...calendarFile },
      ...(invitee.guests ?? []).map(to => guestNotice({ eventTitle: event.title, startAt, endAt, location: event.locationType === "google_meet" ? undefined : event.locationValue }, to, "confirmation")),
      ...operators.map(({ email: to, id, generation }) => ({ to, operatorAccess: { id, generation }, recipientRole: "operator" as const, subject: `New booking: ${event.title}`, ...bookingConfirmationMail({ ...details, recipientRole: "operator" }) })),
    ], event.person, () => ({ subject: `New booking: ${event.title}`, ...bookingConfirmationMail({ ...details, recipientRole: "operator" }) }));
  }

  /** An added person hears about their own booking in the hosts' words, once, at the address recorded for them.
   * An address that already gets this news as an operator, the invitee or a guest is not written to again. */
  private async withPerson(emails: BookingEmail[], person: PersonRef | undefined, mail: () => Pick<BookingEmail, "subject" | "text" | "html" | "mailTemplate" | "handedOver">): Promise<BookingEmail[]> {
    // A client who gave no address is written to by nobody. Everybody else still hears.
    emails = emails.filter(email => !noAddress(email.to));
    const to = person && (await this.profiles.people.mailbox(person.id))?.email;
    if (!person || !to || emails.some(email => email.to.trim().toLowerCase() === to.toLowerCase())) return emails;
    return [...emails, { to, personAccess: { id: person.id }, recipientRole: "operator", ...mail() }];
  }

  private async changeEmails(profile: ProfileRecord, before: BookingRecord, template: "booking_changed" | "booking_cancelled", reason?: string, change: { actor: string; hostActor?: string; newStartAt?: string; newEndAt?: string; newInviteeTimezone?: string; manageUrl?: string; calendarRequired?: boolean; money?: { amount: string; reference: string; kind: "payment" | "deposit" | "setup"; notes: string[] }; handover?: { from: string; event: EventTypeRecord } } = { actor: "the invitee" }): Promise<BookingEmail[]> {
    const to = change.handover?.event;
    const booking = to ? { ...before, eventTitle: to.title, locationType: to.locationType, locationLabel: to.locationLabel, locationValue: to.locationValue, hostTimezone: profile.timezone, person: to.person } : before;
    const changed = template === "booking_cancelled";
    const normalizedReason = reason?.trim() || undefined;
    const inviteeManageUrl = changed ? undefined : change.manageUrl ?? await this.repository.storedManageUrl(booking.id);
    if (!changed && !inviteeManageUrl) throw new Error("Missing invitee manage capability for reschedule notification");
    const startAt = change.newStartAt ?? booking.occurrence.startAt;
    const endAt = change.newEndAt ?? booking.occurrence.endAt;
    const untold = Boolean(normalizedReason) && change.actor === "an operator" && !noAddress(booking.inviteeEmail)
      && await this.repository.reasonUntold(booking.inviteeEmail, { eventTypeId: to?.id ?? booking.eventTypeId ?? null, bookingId: booking.id }, changed ? "cancellation" : "reschedule");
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
      reasonUntold: untold,
      inviteeName: booking.inviteeName,
      inviteeEmail: booking.inviteeEmail,
      ...(change.money ? { payment: change.money } : booking.payment ? { payment: { amount: formatMoney(booking.payment.amountCents, booking.payment.currency), reference: booking.payment.checkoutSessionId, kind: booking.payment.kind } } : {}),
    };
    if (changed) {
      const template = { kind: "booking-cancellation" as const, hostName: profile.name, actor: change.actor, ...(normalizedReason ? { reason: normalizedReason } : {}), ...(untold ? { reasonUntold: true } : {}), ...(change.money ? { payment: change.money } : {}) };
      const inviteeMail = bookingCancellationMail({ ...mailDetails, calendarState: (change.calendarRequired ?? (booking.calendarState !== "not_required")) ? "pending" : "not_required", actor: template.actor, reason: template.reason, recipientRole: "invitee", inviteeName: booking.inviteeName, inviteeEmail: booking.inviteeEmail });
      const hostTemplate = { ...template, actor: change.hostActor ?? change.actor };
      const hostMail = () => {
        const { subject, text, html } = bookingCancellationMail({ ...mailDetails, calendarState: (change.calendarRequired ?? (booking.calendarState !== "not_required")) ? "pending" : "not_required", actor: hostTemplate.actor, reason: template.reason, recipientRole: "operator", inviteeName: booking.inviteeName, inviteeEmail: booking.inviteeEmail });
        return { subject, text, html, mailTemplate: hostTemplate };
      };
      return this.withPerson([
        { to: booking.inviteeEmail, recipientRole: "invitee" as const, messageKind: "cancellation", subject: inviteeMail.subject, text: inviteeMail.text, html: inviteeMail.html, mailTemplate: template, ...(change.manageUrl ? { manageUrl: change.manageUrl } : {}) },
        ...(await this.repository.guests.list(booking.id)).map(to => guestNotice({ eventTitle: booking.eventTitle, startAt, endAt, location: booking.meetingUrl ?? booking.locationValue }, to, "cancellation")),
        ...(await this.repository.listOperatorRecipients()).map(({ email: to, id, generation }) => ({ to, operatorAccess: { id, generation }, recipientRole: "operator" as const, ...hostMail() })),
      ], booking.person, hostMail);
    }
    const handover = (whose: "Your" | "This") => change.handover ? { from: change.handover.from, ...handoverWords(whose, change.handover.from, profile.name, before, booking, startAt, whose === "Your" ? mailDetails.previousInviteeTime : mailDetails.previousHostTime) } : undefined;
    const forInvitee = handover("Your");
    const subject = forInvitee ? `Now with ${profile.name}: ${booking.eventTitle}` : `Rescheduled: ${booking.eventTitle}`;
    const inviteeMail = bookingChangeHtml({ ...mailDetails, handover: forInvitee, recipientRole: "invitee", ...(inviteeManageUrl ? { manageUrl: inviteeManageUrl } : {}) });
    const hostMail = () => ({ subject, ...bookingChangeHtml({ ...mailDetails, actor: change.hostActor ?? change.actor, handover: handover("This"), recipientRole: "operator" }) });
    const told = await this.withPerson([
      { to: booking.inviteeEmail, recipientRole: "invitee", messageKind: "reschedule", changeReason: normalizedReason, ...(forInvitee ? { personChanged: forInvitee.sentence } : {}), subject, text: inviteeMail.text, ...(inviteeManageUrl ? { manageUrl: inviteeManageUrl } : {}), html: inviteeMail.html },
      ...(await this.repository.guests.list(booking.id)).map(to => guestNotice({ eventTitle: booking.eventTitle, startAt, endAt, location: booking.meetingUrl ?? booking.locationValue }, to, "reschedule")),
      ...(await this.repository.listOperatorRecipients()).map(({ email: to, id, generation }) => ({ to, operatorAccess: { id, generation }, recipientRole: "operator" as const, ...hostMail() })),
    ], booking.person, hostMail);
    return forInvitee ? this.withPerson(told, before.person, () => ({ ...hostMail(), handedOver: true })) : told;
  }
}

/** Who the mail says made the change. A tool's change reaches the invitee under the host's name, a credential's default
 * display name (API-003), and the host's side by the credential's own. */
const changedBy = (profile: ProfileRecord, tool: BookingTool | undefined) => tool ? { actor: profile.name, hostActor: tool.name } : { actor: "the invitee" };

/** The booking's place with the other person: what the invitee chose where that person offers it too, else that person's
 * one fixed place. Nothing when the invitee would have to choose or answer again. */
function placeAfterHandover(event: EventTypeRecord, booking: BookingRecord): EventTypeRecord | undefined {
  const offered = offeredLocations(event).filter(location => location.type !== "google_meet"), asked = (type: string) => type === "invitee_phone" || type === "ask_invitee";
  const same = offered.find(location => location.type === booking.locationType && (asked(location.type) || location.value.trim() === booking.locationValue));
  const place = same ?? (offered.length === 1 && !asked(offered[0].type) ? offered[0] : undefined);
  return place && { ...event, locationType: place.type, locationLabel: place.label, locationValue: same ? booking.locationValue : place.value.trim() };
}

function handoverWords(whose: "Your" | "This", from: string, to: string, before: BookingRecord, after: BookingRecord, startAt: string, previousTime: string) {
  const sameTime = startAt === before.occurrence.startAt;
  return { sameTime, sentence: [`${whose} booking is now with ${to} instead of ${from}.`,
    sameTime ? "The time has not changed." : `The time has changed too. It was ${previousTime}.`,
    ...(after.locationValue === before.locationValue ? [] : [`The place is new: ${after.locationLabel}, ${after.locationValue}.`])].join(" ") };
}


function isIsoInstant(value: string) {
  return Number.isFinite(Date.parse(value)) && value.endsWith("Z");
}

async function hashPayload(payload: { startAt: string; inviteeTimezone: string; name: string; email: string; answers: unknown; durationMinutes?: number; attribution?: BookingAttribution }) {
  const source = new TextEncoder().encode(stableJson(payload));
  const digest = await crypto.subtle.digest("SHA-256", source);
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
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
