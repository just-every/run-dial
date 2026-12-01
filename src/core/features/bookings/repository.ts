import { GroupWaitlistRepository, groupClaimPredicate, slotLedgerPredicate } from "../group-events";
import { conversionStatements } from "../analytics";
import { routingConversionStatement, routingSubmissionForSelection } from "../routing";
import { entitlementGuard, redeemStatements, restoreEntitlementStatements } from "../payments";
import { ApprovalsRepository } from "./approvals";
import { GuestsRepository } from "./guests";
import { offeredHoldPredicate } from "../booking-links";
import { RescheduleRequestsRepository } from "./reschedule-requests";
import { bookingCorrespondenceStatements } from "./booking-correspondence";
import { contactHost } from "./contact-host";
import { inviteeChangePolicyPredicate } from "../event-types";
import { bookingPresentationStatements } from "./booking-presentation";
import { BookingLimits, activeApprovalIntervals, approvalHoldPredicate } from "../availability";
import { operatorBookingWhere, operatorBookingOrder, type OperatorBookingFilters } from "./operator-filters";
import { bookingChoiceProjection } from "./reporting-choice";
import { foldBookingSearch } from "./search/case-fold.mjs";
import { bookingExportRows } from "./operator-export";
import { PublicAbuseRepository, blockedAddressSql, blockedAddressValues } from "../public-abuse";
import { linkedBookingAcknowledgement } from "../availability-requests";
import { restoreCalendarConflict, closeCalendarConflicts } from "./calendar-conflicts";
import { cancellationOutboxStatements, outboxStatements } from "./write-commands";
import { readOperatorCreation, isErasedOperatorCreation, operatorCreationStatement, type OperatorCreationIdentity } from "./operator-creation-receipts";
import { hydrateOperatorBooking, hydrateOperatorBookings, type OperatorBookingRow } from "./operator-booking-hydration";
import { NoShowRebookingRepository } from "../workflows";
import { createId } from "../../shared/ids";
import { blockedProbe, holdAdmission, nonceAdmission, slotClaimGuard } from "./claim-guard";
import { closePollStatements, pollBookingAdmission, type PollBookingSource } from "./poll-claim";
import { activeHoldIntervals, paymentHoldPredicate, PaymentsRepository } from "../payments";
import { supportsWeeklySeries } from "../recurring-bookings";
import { seriesAdmission, seriesMembers, seriesMembershipStatement, seriesCancellationAdmission } from "./series-statements";
import type { BookingClaim, BookingEmail, BookingRecord, BookingSelection } from "./types";

type OperatorBookingClaim = Omit<BookingClaim, "nonceId" | "nonceHash" | "payloadHash"> & { hostName: string; requestId?: string; creationIdentity?: OperatorCreationIdentity; poll?: PollBookingSource };

type NonceRecord = {
  id: string;
  linkId: string | null;
  waitlistEntryId: string | null;
  purpose: "confirm" | "reschedule";
  eventTypeId: string;
  bookingId: string | null;
  selectionStartAt: string;
  selectionEndAt: string;
  inviteeTimezone: string;
  expiresAt: string;
  consumedAt: string | null;
  payloadHash: string | null;
  resultBookingId: string | null;
};

type ManageTokenLookup = { booking: BookingRecord; status: "active" | "expired" | "rotated" | "invalidated" };
export class BookingsRepository {
  readonly waitlists: GroupWaitlistRepository;
  readonly requests: RescheduleRequestsRepository;
  readonly guests: GuestsRepository;
  readonly approvals: ApprovalsRepository;
  constructor(private readonly binding: D1Database) { this.waitlists = new GroupWaitlistRepository(binding); this.requests = new RescheduleRequestsRepository(binding); this.guests = new GuestsRepository(binding); this.approvals = new ApprovalsRepository(binding); }

  async createNonce(input: {
    nonceHash: string;
    linkId?: string;
    waitlistEntryId?: string;
    routing?: { conversionHash: string; hostId: string };
    purpose: "confirm" | "reschedule";
    eventTypeId: string;
    bookingId?: string;
    selection: BookingSelection;
    expiresAt: string;
    now: string;
  }) {
    const id = createId();
    const waitlistEntryId = input.waitlistEntryId ?? null;
    const result = await this.binding.prepare(`INSERT INTO booking_nonces
      (id, nonce_hash, purpose, event_type_id, booking_id, selection_start_at, selection_end_at, invitee_timezone, expires_at, created_at, link_id, group_waitlist_entry_id, routing_submission_id)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${routingSubmissionForSelection}
      WHERE ? IS NULL OR EXISTS (SELECT 1 FROM active_group_waitlist WHERE id=? AND state='offered')`)
      .bind(id, input.nonceHash, input.purpose, input.eventTypeId, input.bookingId ?? null, input.selection.startAt, input.selection.endAt,
        input.selection.inviteeTimezone, input.expiresAt, input.now, input.linkId ?? null, waitlistEntryId,
        input.routing?.conversionHash ?? null, input.now, input.eventTypeId, input.routing?.hostId ?? null,
        waitlistEntryId, waitlistEntryId).run();
    return result.meta.changes ? id : undefined;
  }

  async getNonce(nonceHash: string): Promise<NonceRecord | undefined> {
    const row = await this.binding
      .prepare("SELECT id, link_id AS linkId, group_waitlist_entry_id AS waitlistEntryId, purpose, event_type_id AS eventTypeId, booking_id AS bookingId, selection_start_at AS selectionStartAt, selection_end_at AS selectionEndAt, invitee_timezone AS inviteeTimezone, expires_at AS expiresAt, consumed_at AS consumedAt, payload_hash AS payloadHash, result_booking_id AS resultBookingId FROM booking_nonces WHERE nonce_hash = ?")
      .bind(nonceHash)
      .first<NonceRecord>();
    return row ?? undefined;
  }

  /** A free confirmation is admitted by its nonce; a paid conversion only by its still-active payment hold,
   * whose own statements (payment record, hold confirmation) commit in the same transaction. */
  async claim(input: BookingClaim, payment?: { holdId: string; statements: D1PreparedStatement[] }, approval?: {id:string;operatorId:string}): Promise<"claimed" | "slot_taken" | "blocked"> {
    const event = input.event;
    const nonce = await this.getNonce(input.nonceHash);
    const approvalAdmission = approval && payment ? {sql:"EXISTS(SELECT 1 FROM booking_approval_requests WHERE id=? AND state='pending' AND claim_json IS NOT NULL AND json_extract(payment_json,'$.holdId')=? AND ((json_extract(payment_json,'$.mode')='payment' AND json_extract(payment_json,'$.state')='capture_pending') OR (json_extract(payment_json,'$.mode')='setup' AND json_extract(payment_json,'$.state')='authorized' AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')))) AND EXISTS(SELECT 1 FROM payment_holds WHERE id=? AND state IN ('held','processing') AND claim_json IS NOT NULL)",params:[approval.id,payment.holdId,payment.holdId]} : undefined;
    const waitlistEntryId = nonce?.waitlistEntryId ?? undefined;
    const guard = await slotClaimGuard(this.binding, { ...input, waitlistEntryId }, approvalAdmission ?? (approval ? {sql:"EXISTS(SELECT 1 FROM booking_approval_requests WHERE id=? AND state='pending' AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')) AND EXISTS(SELECT 1 FROM booking_nonces n WHERE n.id=? AND (n.link_id IS NULL OR EXISTS(SELECT 1 FROM booking_links l WHERE l.id=n.link_id AND l.consumed_at IS NULL AND l.revoked_at IS NULL AND l.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))))",params:[approval.id,input.nonceId]} : payment ? holdAdmission(payment.holdId) : nonceAdmission(input.nonceId, input.nonceHash, input.now)), nonce?.linkId, payment?.holdId, approval?.id);
    if(input.entitlement) {
      const credit=entitlementGuard(input.entitlement.id,input.entitlement.units,event.id,input.entitlement.at,payment?.holdId);
      guard.sql+=` AND ${credit.sql}`;guard.params.push(...credit.params);
    }
    const statements: D1PreparedStatement[] = [
      ...this.confirmedBookingStatements(input, guard),
      this.binding.prepare("UPDATE booking_links SET consumed_at=?,consumed_booking_id=?,updated_at=? WHERE id=(SELECT link_id FROM booking_nonces WHERE id=?) AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM bookings WHERE id=?)").bind(input.now,input.bookingId,input.now,input.nonceId,input.bookingId),
      this.binding.prepare(`UPDATE availability_requests SET state = 'handled', booking_id = ?, handled_at = ?, updated_at = ?
        WHERE state = 'submitted' AND id = (SELECT availability_request_id FROM booking_links WHERE consumed_booking_id = ?)`)
        .bind(input.bookingId, input.now, input.now, input.bookingId),
      payment || approval
        // The hold consumed the nonce when the slot was held; the paid booking becomes its replay result.
        ? this.binding.prepare("UPDATE booking_nonces SET result_booking_id = ? WHERE id = ? AND nonce_hash = ? AND EXISTS (SELECT 1 FROM bookings WHERE id = ?)").bind(input.bookingId, input.nonceId, input.nonceHash, input.bookingId)
        : this.binding.prepare(
          "UPDATE booking_nonces SET consumed_at = ?, payload_hash = ?, result_booking_id = ? WHERE id = ? AND nonce_hash = ? AND consumed_at IS NULL AND EXISTS (SELECT 1 FROM bookings WHERE id = ?)",
        ).bind(input.now, input.payloadHash, input.bookingId, input.nonceId, input.nonceHash, input.bookingId),
      ...(input.entitlement ? redeemStatements(this.binding,input.bookingId,input.entitlement,input.now) : []),
      ...(payment?.statements ?? []),
      ...(approval ? [this.approvals.approvedStatement(approval.id,input.bookingId,approval.operatorId,input.now)] : []),
    ];
    statements.push(blockedProbe(this.binding, input.invitee.email));
    const results = await this.binding.batch(statements);
    // D1 includes search-trigger writes in meta.changes; any successful insert wins.
    return results[0].meta.changes > 0 ? "claimed" : (results.at(-1)?.results[0] as { blocked: number }).blocked ? "blocked" : "slot_taken";
  }

  supportsWeeklySeries(event: BookingClaim["event"]) {
    return supportsWeeklySeries(this.binding, event);
  }

  seriesMembers(bookingId: string, now: string) {
    return seriesMembers(this.binding, bookingId, now);
  }

  async claimWeeklySeries(claims: BookingClaim[], handle: string, closureRevision: string | null) {
    const first = claims[0];
    const admission = seriesAdmission(first, handle, closureRevision);
    const guards = await Promise.all(claims.map(claim => slotClaimGuard(this.binding, claim, admission)));
    try {
      await this.binding.batch([
        // Each guard sees the earlier members, so shared limits apply to the series as a whole.
        ...claims.flatMap((claim, index) => this.confirmedBookingStatements(claim, guards[index])),
        seriesMembershipStatement(this.binding, claims),
        this.binding.prepare(`UPDATE booking_nonces SET consumed_at=?, payload_hash=?, result_booking_id=?
          WHERE id=? AND nonce_hash=? AND consumed_at IS NULL`).bind(first.now, first.payloadHash, first.bookingId, first.nonceId, first.nonceHash),
      ]);
      return true;
    } catch (error) {
      if (error instanceof Error && error.message.includes("NOT NULL constraint failed: booking_series_members.booking_id")) return false;
      throw error;
    }
  }

  private confirmedBookingStatements(input: BookingClaim, guard: {sql: string; params: unknown[]}) {
    const event = input.event;
    // Claims held before the preference migration may carry a localized confirmation.
    const language = input.preferences?.language ?? event.confirmationLanguage
      ?? input.emails.find(email => email.recipientRole === "invitee" && email.messageKind === "confirmation")?.confirmationLanguage
      ?? "en";
    const meetingState = event.locationType === "google_meet" ? "pending" : "not_required";
    return [
      this.binding.prepare(
        `INSERT INTO bookings (id, event_type_id, event_slug, event_title, duration_minutes, location_type, location_label, location_value, invitee_name, invitee_email, host_timezone, invitee_timezone, state, ical_uid, calendar_required, calendar_state, meeting_state, meeting_url, created_at, updated_at, attribution_json, post_booking_redirect_url, invitee_language, invitee_time_format, calendar_free_host_id, round_robin_public_host_id)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, 'pending', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE ${guard.sql}`,
      ).bind(input.bookingId, event.id, event.slug, event.title, (Date.parse(input.selection.endAt) - Date.parse(input.selection.startAt)) / 60_000, event.locationType, event.locationLabel, event.locationValue, input.invitee.name, input.invitee.email, input.hostTimezone, input.selection.inviteeTimezone, `dial-${input.bookingId}@dial`, input.calendarPayload ? 1 : 0, meetingState, input.now, input.now, JSON.stringify(input.attribution ?? {}), input.postBookingRedirectUrl ?? null, language, input.preferences?.timeFormat ?? "12", event.calendarFreeHostId ?? null, input.poolAssignment?.publicHostId ?? null, ...guard.params),
      this.binding.prepare(
        "INSERT INTO booking_occurrences (id, booking_id, sequence, start_at, end_at, occupied_start_at, occupied_end_at, host_date, state, is_current, created_at) SELECT ?, ?, 0, ?, ?, ?, ?, ?, 'current', 1, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?)",
      ).bind(input.occurrenceId, input.bookingId, input.selection.startAt, input.selection.endAt, input.occupiedStartAt, input.occupiedEndAt, input.hostDate, input.now, input.bookingId),
      this.binding.prepare("UPDATE bookings SET current_occurrence_id = ? WHERE id = ? AND current_occurrence_id IS NULL").bind(input.occurrenceId, input.bookingId),
      ...(input.poolAssignment ? [this.binding.prepare("UPDATE event_types SET round_robin_sequence=round_robin_sequence+1 WHERE id=? AND EXISTS (SELECT 1 FROM bookings WHERE id=?)").bind(event.id, input.bookingId)] : []),
      ...bookingCorrespondenceStatements(this.binding, input.bookingId, event.id, input.now),
      ...this.guests.claimStatements(input),
      ...bookingPresentationStatements(this.binding, input, true),
      ...answerStatements(this.binding, input.bookingId, event.questions, input.invitee.answers, input.now),
      this.binding.prepare(
        "INSERT INTO booking_manage_tokens (id, booking_id, token_hash, expires_at, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?)",
      ).bind(input.manageTokenId, input.bookingId, input.manageTokenHash, input.manageTokenExpiresAt, input.now, input.now, input.bookingId),
      this.binding.prepare(
        "INSERT INTO booking_history (id, booking_id, occurrence_id, action, actor_type, actor_id, new_start_at, reason, created_at) SELECT ?, ?, ?, 'created', 'invitee', NULL, ?, ?, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?)",
      ).bind(createId(), input.bookingId, input.occurrenceId, input.selection.startAt, input.poolAssignment?.reason ?? null, input.now, input.bookingId),
      ...outboxStatements(this.binding, input.bookingId, input.occurrenceId, input.calendarPayload, input.emails, input.now),
      ...conversionStatements(this.binding, input),
      routingConversionStatement(this.binding, input.bookingId, input.nonceId, input.now),
    ];
  }

  /** PAY-001: hold the slot for one payer through the same atomic guard, consuming the selection nonce so a
   * replay finds this hold. The pending claim and payer address live only on the active hold. */
  async claimPaymentHold(input: BookingClaim, hold: { id: string; kind: "payment" | "setup"; accountId: string; amountCents: number; returnTokenHash: string; returnExpiresAt: string; expiresAt: string }): Promise<"claimed" | "slot_taken" | "blocked"> {
    const nonce = await this.getNonce(input.nonceHash);
    const guard = await slotClaimGuard(this.binding, input, nonceAdmission(input.nonceId, input.nonceHash, input.now), nonce?.linkId);
    if(input.entitlement) {
      const credit=entitlementGuard(input.entitlement.id,input.entitlement.units,input.event.id,input.entitlement.at);
      guard.sql+=` AND ${credit.sql}`;guard.params.push(...credit.params);
    }
    const results = await this.binding.batch([
      this.binding.prepare(`INSERT INTO payment_holds (id, nonce_id, event_type_id, link_id, account_id, state, start_at, end_at, occupied_start_at, occupied_end_at, host_date, amount_cents, currency, checkout_session_id, checkout_url, return_token_hash, return_expires_at, claim_json, invitee_email_folded, booking_id, ended_reason, expires_at, created_at, updated_at, kind)
        SELECT ?, ?, ?, ?, ?, 'held', ?, ?, ?, ?, ?, ?, 'usd', NULL, NULL, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?
        WHERE ${guard.sql} AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM payment_holds other WHERE other.link_id = ? AND other.state IN ('held', 'processing')))`)
        .bind(hold.id, input.nonceId, input.event.id, nonce?.linkId ?? null, hold.accountId, input.selection.startAt, input.selection.endAt, input.occupiedStartAt, input.occupiedEndAt, input.hostDate, hold.amountCents, hold.returnTokenHash, hold.returnExpiresAt, JSON.stringify({ ...input, emails: [] }), foldBookingSearch(input.invitee.email), hold.expiresAt, input.now, input.now, hold.kind, ...guard.params, nonce?.linkId ?? null, nonce?.linkId ?? null),
      this.binding.prepare("UPDATE booking_nonces SET consumed_at = ?, payload_hash = ? WHERE id = ? AND nonce_hash = ? AND consumed_at IS NULL AND EXISTS (SELECT 1 FROM payment_holds WHERE id = ?)").bind(input.now, input.payloadHash, input.nonceId, input.nonceHash, hold.id),
      blockedProbe(this.binding, input.invitee.email),
    ]);
    return results[0].meta.changes > 0 ? "claimed" : (results.at(-1)?.results[0] as { blocked: number }).blocked ? "blocked" : "slot_taken";
  }

  async requestBrowserTimezone(requestId: string) {
    const row = await this.binding.prepare("SELECT browser_timezone AS browserTimezone FROM availability_requests WHERE id=?").bind(requestId).first<{ browserTimezone: string | null }>();
    return row?.browserTimezone ?? null;
  }

  operatorCreationReceipt(keyHash: string) { return readOperatorCreation(this.binding, keyHash); }
  operatorCreationErased(keyHash: string, operatorId: string) { return isErasedOperatorCreation(this.binding, keyHash, operatorId); }

  /** An operator uses the same conflict-protected write without a public nonce. */
  async claimForOperator(input: OperatorBookingClaim, operatorId: string): Promise<"claimed" | "slot_taken" | "blocked"> {
    const event = input.event;
    const requestForAcknowledgement = input.requestId
      ? await this.binding.prepare("SELECT event_title AS eventTitle FROM availability_requests WHERE id = ?").bind(input.requestId).first<{ eventTitle: string }>()
      : undefined;
    const meetingState = event.locationType === "google_meet" ? "pending" : "not_required";
    const guard = await slotClaimGuard(this.binding, input, input.poll ? pollBookingAdmission(input.poll, event) : {
      sql: `(? IS NULL OR (NOT EXISTS (SELECT 1 FROM operator_creation_receipts WHERE key_hash = ?) AND NOT EXISTS (SELECT 1 FROM operator_creation_tombstones WHERE key_hash = ?)))
        AND (? IS NULL OR EXISTS (SELECT 1 FROM availability_requests r WHERE r.id = ? AND r.state = 'submitted' AND r.event_type_id = ? AND lower(r.invitee_email) = lower(?)))`,
      params: [input.creationIdentity?.keyHash ?? null, input.creationIdentity?.keyHash ?? null, input.creationIdentity?.keyHash ?? null, input.requestId ?? null, input.requestId ?? null, event.id, input.invitee.email],
    }, input.poll?.holdLinkId);
    const statements: D1PreparedStatement[] = [
      this.binding.prepare(
        `INSERT INTO bookings (id, event_type_id, event_slug, event_title, duration_minutes, location_type, location_label, location_value, invitee_name, invitee_email, host_timezone, invitee_timezone, state, ical_uid, calendar_required, calendar_state, meeting_state, meeting_url, created_at, updated_at, invitee_language, calendar_free_host_id)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, 'pending', ?, NULL, ?, ?, ?, ?
         WHERE ${guard.sql}`,
      ).bind(input.bookingId, event.id, event.slug, event.title, (Date.parse(input.selection.endAt) - Date.parse(input.selection.startAt)) / 60_000, event.locationType, event.locationLabel, event.locationValue, input.invitee.name, input.invitee.email, input.hostTimezone, input.selection.inviteeTimezone, `dial-${input.bookingId}@dial`, input.calendarPayload ? 1 : 0, meetingState, input.now, input.now, event.confirmationLanguage, event.calendarFreeHostId ?? null, ...guard.params),
      this.binding.prepare(
        "INSERT INTO booking_occurrences (id, booking_id, sequence, start_at, end_at, occupied_start_at, occupied_end_at, host_date, state, is_current, created_at) SELECT ?, ?, 0, ?, ?, ?, ?, ?, 'current', 1, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?)",
      ).bind(input.occurrenceId, input.bookingId, input.selection.startAt, input.selection.endAt, input.occupiedStartAt, input.occupiedEndAt, input.hostDate, input.now, input.bookingId),
      this.binding.prepare("UPDATE bookings SET current_occurrence_id = ? WHERE id = ? AND current_occurrence_id IS NULL").bind(input.occurrenceId, input.bookingId),
      ...bookingCorrespondenceStatements(this.binding, input.bookingId, event.id, input.now),
      ...this.guests.claimStatements(input),
      ...bookingPresentationStatements(this.binding, input, false, input.requestId),
      ...answerStatements(this.binding, input.bookingId, event.questions, input.invitee.answers, input.now),
      this.binding.prepare(
        "INSERT INTO booking_manage_tokens (id, booking_id, token_hash, expires_at, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?)",
      ).bind(input.manageTokenId, input.bookingId, input.manageTokenHash, input.manageTokenExpiresAt, input.now, input.now, input.bookingId),
      this.binding.prepare(
        "INSERT INTO booking_history (id, booking_id, occurrence_id, action, actor_type, actor_id, new_start_at, created_at) SELECT ?, ?, ?, 'created', 'operator', ?, ?, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?)",
      ).bind(createId(), input.bookingId, input.occurrenceId, operatorId, input.selection.startAt, input.now, input.bookingId),
      ...(input.requestId ? [this.binding.prepare("UPDATE availability_requests SET state = 'handled', booking_id = ?, handled_at = ?, state_changed_by_operator_id = ?, updated_at = ? WHERE id = ? AND state = 'submitted' AND EXISTS (SELECT 1 FROM bookings WHERE id = ?)").bind(input.bookingId, input.now, operatorId, input.now, input.requestId, input.bookingId)] : []),
      ...(input.requestId && requestForAcknowledgement ? [linkedBookingAcknowledgement(this.binding, input.requestId, input.bookingId, input.hostName, requestForAcknowledgement.eventTitle, input.now)] : []),
      ...outboxStatements(this.binding, input.bookingId, input.occurrenceId, input.calendarPayload, input.emails, input.now),
      ...(input.creationIdentity ? [operatorCreationStatement(this.binding, input.creationIdentity, operatorId, input.bookingId, input.now)] : []),
      ...(input.poll ? closePollStatements(this.binding, input.poll.pollId, input.now, { bookingId: input.bookingId, candidateId: input.poll.candidate.id }) : []),
    ];
    statements.push(this.binding.prepare(`SELECT ${blockedAddressSql} AS blocked`).bind(...blockedAddressValues(input.invitee.email)));
    const results = await this.binding.batch(statements);
    // D1 includes search-trigger writes in meta.changes; any successful insert wins.
    return results[0].meta.changes > 0 ? "claimed" : (results.at(-1)?.results[0] as { blocked: number }).blocked ? "blocked" : "slot_taken";
  }

  async getById(id: string): Promise<BookingRecord | undefined> {
    const row = await this.binding
      .prepare(
        `SELECT b.calendar_free_host_id AS calendarFreeHostId, b.round_robin_public_host_id AS roundRobinPublicHostId, b.imported, b.attribution_json AS attributionJson, b.post_booking_redirect_url AS postBookingRedirectUrl, b.invitee_language AS inviteeLanguage, b.invitee_time_format AS inviteeTimeFormat, b.id, b.event_type_id AS eventTypeId, b.event_slug AS eventSlug, b.event_title AS eventTitle, b.location_type AS locationType, b.location_label AS locationLabel, b.location_value AS locationValue, b.invitee_name AS inviteeName, b.invitee_email AS inviteeEmail, b.host_timezone AS hostTimezone, b.invitee_timezone AS inviteeTimezone, b.state, b.ical_uid AS icalUid, CASE WHEN b.calendar_required = 0 THEN 'not_required' ELSE b.calendar_state END AS calendarState, b.meeting_state AS meetingState, b.meeting_url AS meetingUrl, b.calendar_provider_event_id AS calendarProviderEventId, b.calendar_provider_updated_at AS calendarProviderUpdatedAt, b.created_at AS createdAt, b.updated_at AS updatedAt, b.cancelled_at AS cancelledAt, b.cancelled_reason AS cancelledReason,
          o.id AS occurrenceId, o.sequence AS occurrenceSequence, o.start_at AS occurrenceStartAt, o.end_at AS occurrenceEndAt, o.occupied_start_at AS occupiedStartAt, o.occupied_end_at AS occupiedEndAt, o.host_date AS hostDate, o.state AS occurrenceState, o.is_current AS isCurrent
         FROM bookings b JOIN booking_occurrences o ON o.id = b.current_occurrence_id WHERE b.id = ?`,
      )
      .bind(id)
      .first<OperatorBookingRow>();
    if (!row) return undefined;
    const [booking, payment] = await Promise.all([hydrateOperatorBooking(this.binding, row), new PaymentsRepository(this.binding).bookingPayment(id)]);
    return payment ? { ...booking, payment } : booking;
  }

  async getByConsumedNonce(nonce: NonceRecord): Promise<BookingRecord | undefined> {
    return nonce.resultBookingId ? this.getById(nonce.resultBookingId) : undefined;
  }

  async getByProviderEventId(providerEventId: string): Promise<BookingRecord | undefined> {
    const row = await this.binding.prepare("SELECT id FROM bookings WHERE calendar_provider_event_id = ?").bind(providerEventId).first<{ id: string }>();
    return row ? this.getById(row.id) : undefined;
  }

  async advanceCalendarWatermark(booking: BookingRecord, providerUpdatedAt: string) {
    await this.binding.prepare("UPDATE bookings SET calendar_provider_updated_at = ? WHERE id = ? AND current_occurrence_id = ? AND (calendar_provider_updated_at IS NULL OR calendar_provider_updated_at < ?)").bind(providerUpdatedAt, booking.id, booking.occurrence.id, providerUpdatedAt).run();
  }

  async enqueueCalendarRepair(booking: BookingRecord, source: string) {
    const now = new Date().toISOString();
    if (booking.calendarState === "not_required") return;
    const kind = booking.state === "cancelled" ? "calendar_cancel" : "calendar_upsert";
    const payload = { bookingId: booking.id, occurrenceId: booking.occurrence.id, icalUid: booking.icalUid, eventTitle: booking.eventTitle, startAt: booking.occurrence.startAt, endAt: booking.occurrence.endAt, hostTimezone: booking.hostTimezone, invitee: { name: booking.inviteeName, email: booking.inviteeEmail }, location: booking.locationValue, locationType: booking.locationType };
    const id = createId();
    await this.binding.batch([
      this.binding.prepare("INSERT INTO delivery_outbox (id, kind, idempotency_key, booking_id, occurrence_id, request_id, payload_json, state, attempts, next_attempt_at, created_at, updated_at) SELECT ?, ?, ?, id, ?, NULL, ?, 'pending', 0, ?, ?, ? FROM bookings WHERE id = ? AND current_occurrence_id = ? ON CONFLICT(idempotency_key) DO NOTHING").bind(id, kind, `booking:${booking.id}:repair:${source}`, booking.occurrence.id, JSON.stringify(payload), now, now, now, booking.id, booking.occurrence.id),
      this.binding.prepare("UPDATE bookings SET calendar_state = 'pending' WHERE id = ? AND current_occurrence_id = ? AND EXISTS (SELECT 1 FROM delivery_outbox WHERE id = ?)").bind(booking.id, booking.occurrence.id, id),
    ]);
  }

  async recordCalendarConflict(input: { booking: BookingRecord; providerEventId: string; providerUpdatedAt: string; externalStartAt?: string; externalEndAt?: string; externalLocation?: string }) {
    const canonicalLocation = input.booking.locationType === "google_meet" ? (input.booking.locationValue || "Google Meet") : input.booking.locationValue;
    const now = new Date().toISOString();
    await this.binding.batch([
      this.binding.prepare("INSERT INTO booking_calendar_conflicts (id, booking_id, occurrence_id, provider_event_id, provider_updated_at, canonical_start_at, canonical_end_at, canonical_location, external_start_at, external_end_at, external_location, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?) ON CONFLICT(booking_id, occurrence_id, provider_event_id, provider_updated_at) DO NOTHING")
        .bind(createId(), input.booking.id, input.booking.occurrence.id, input.providerEventId, input.providerUpdatedAt, input.booking.occurrence.startAt, input.booking.occurrence.endAt, canonicalLocation, input.externalStartAt ?? null, input.externalEndAt ?? null, input.externalLocation ?? null, now, now),
      this.binding.prepare("UPDATE bookings SET calendar_provider_updated_at = ?, updated_at = ? WHERE id = ? AND (calendar_provider_updated_at IS NULL OR calendar_provider_updated_at < ?)")
        .bind(input.providerUpdatedAt, now, input.booking.id, input.providerUpdatedAt),
    ]);
  }

  async restoreCalendarConflict(booking: BookingRecord, conflictId: string, now: string) {
    return restoreCalendarConflict(this.binding, booking, conflictId, now);
  }

  async findManageToken(tokenHash: string, now: string): Promise<ManageTokenLookup | undefined> {
    const token = await this.binding
      .prepare("SELECT booking_id AS bookingId, expires_at AS expiresAt, rotated_at AS rotatedAt, invalidated_at AS invalidatedAt FROM booking_manage_tokens WHERE token_hash = ?")
      .bind(tokenHash)
      .first<{ bookingId: string; expiresAt: string; rotatedAt: string | null; invalidatedAt: string | null }>();
    if (!token) return undefined;
    const booking = await this.getById(token.bookingId);
    if (!booking) return undefined;
    const status = token.invalidatedAt ? "invalidated" : token.rotatedAt ? "rotated" : token.expiresAt <= now ? "expired" : "active";
    return { booking, status };
  }

  async listInternalClaims(startAt: string, endAt: string, excludedBookingId?: string, hostId?: string | null) {
    const records = await this.binding
      .prepare(
        `SELECT o.occupied_start_at AS startAt, o.occupied_end_at AS endAt, o.host_date AS hostDate
         FROM booking_occurrences o JOIN bookings b ON b.id = o.booking_id
         WHERE o.is_current = 1 AND o.blocks_time = 1 AND b.state IN ('confirmed', 'rescheduled')
           AND b.calendar_free_host_id IS ? AND o.occupied_start_at < ? AND o.occupied_end_at > ?
           AND (? IS NULL OR b.id <> ?)`,
      )
      .bind(hostId ?? null, endAt, startAt, excludedBookingId ?? null, excludedBookingId ?? null)
      .all<{ startAt: string; endAt: string; hostDate: string }>();
    return [...records.results, ...await activeHoldIntervals(this.binding, startAt, endAt, excludedBookingId, hostId),...await activeApprovalIntervals(this.binding,startAt,endAt,excludedBookingId,hostId)];
  }

  async contactHost(booking: BookingRecord, key: string, message: string | undefined, now: string) {
    return contactHost(this.binding, booking, key, message, now);
  }

  async listOperatorRecipients() {
    const result = await this.binding.prepare("SELECT o.id,o.email,o.access_generation AS generation FROM operators o JOIN oa_operators a ON a.id=o.id WHERE o.removed_at IS NULL AND a.status='active' AND a.role='owner' ORDER BY o.created_at").all<{ id: string; email: string; generation: number }>();
    return result.results;
  }

  async listForOperator(filters: OperatorBookingFilters, now: string) {
    const { clause, values } = operatorBookingWhere(filters, now);
    const order = operatorBookingOrder(filters);
    const choice = bookingChoiceProjection(filters.questionKey);
    const results = await this.binding.prepare(
      `SELECT b.calendar_free_host_id AS calendarFreeHostId, b.round_robin_public_host_id AS roundRobinPublicHostId, b.imported, b.attribution_json AS attributionJson, b.post_booking_redirect_url AS postBookingRedirectUrl, b.invitee_language AS inviteeLanguage, b.invitee_time_format AS inviteeTimeFormat, b.id, b.event_type_id AS eventTypeId, b.event_slug AS eventSlug, b.event_title AS eventTitle, b.location_type AS locationType, b.location_label AS locationLabel, b.location_value AS locationValue, b.invitee_name AS inviteeName, b.invitee_email AS inviteeEmail, b.host_timezone AS hostTimezone, b.invitee_timezone AS inviteeTimezone, b.state, b.ical_uid AS icalUid, CASE WHEN b.calendar_required = 0 THEN 'not_required' ELSE b.calendar_state END AS calendarState, b.meeting_state AS meetingState, b.meeting_url AS meetingUrl, b.calendar_provider_event_id AS calendarProviderEventId, b.calendar_provider_updated_at AS calendarProviderUpdatedAt, b.created_at AS createdAt, b.updated_at AS updatedAt, b.cancelled_at AS cancelledAt, b.cancelled_reason AS cancelledReason,
        o.id AS occurrenceId, o.sequence AS occurrenceSequence, o.start_at AS occurrenceStartAt, o.end_at AS occurrenceEndAt, o.occupied_start_at AS occupiedStartAt, o.occupied_end_at AS occupiedEndAt, o.host_date AS hostDate, o.state AS occurrenceState, o.is_current AS isCurrent${choice.column}
       FROM bookings b JOIN booking_occurrences o ON ${clause} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ).bind(...choice.bindings, ...values, filters.limit ?? 500, filters.offset ?? 0).all<OperatorBookingRow>();
    const [bookings, payments] = await Promise.all([hydrateOperatorBookings(this.binding, results.results), new PaymentsRepository(this.binding).bookingPayments(results.results.map(row => row.id))]);
    return bookings.map(booking => payments.has(booking.id) ? { ...booking, payment: payments.get(booking.id) } : booking);
  }

  exportForOperator(filters: OperatorBookingFilters, now: string) {
    return bookingExportRows(this.binding, filters, now);
  }

  async countForOperator(filters: OperatorBookingFilters, now: string) {
    const { clause, values } = operatorBookingWhere(filters, now);
    const result = await this.binding.prepare(`SELECT COUNT(DISTINCT b.id) AS totalCount FROM bookings b JOIN booking_occurrences o ON ${clause}`).bind(...values).first<{ totalCount: number }>();
    return result?.totalCount ?? 0;
  }

  async markAttendance(booking: BookingRecord, operatorId: string, status: "attended" | "no_show", note: string, now: string) {
    const workflow = status === "no_show"
      ? new NoShowRebookingRepository(this.binding).queueOnMark(booking.id, booking.occurrence.id, now)
      : [];
    await this.binding.batch([
      ...workflow,
      this.binding.prepare("INSERT INTO booking_attendance (booking_id, status, note, marked_by_operator_id, marked_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(booking_id) DO UPDATE SET status = excluded.status, note = excluded.note, marked_by_operator_id = excluded.marked_by_operator_id, marked_at = excluded.marked_at").bind(booking.id, status, note, operatorId, now),
      this.binding.prepare("INSERT INTO booking_history (id, booking_id, occurrence_id, action, actor_type, actor_id, reason, created_at) VALUES (?, ?, ?, 'attendance_marked', 'operator', ?, ?, ?)").bind(createId(), booking.id, booking.occurrence.id, operatorId, status, now),
    ]);
  }

  isBlocked(email: string) { return new PublicAbuseRepository(this.binding).isBlocked(email); }
  limitExclusions(eventId: string, zone: string, startAt: string, endAt: string, email: string, excludedBookingId?: string) {
    return new BookingLimits(this.binding).evaluate(eventId, zone, startAt, endAt, email, excludedBookingId);
  }

  /** `money` holds PAY-003's pending refund or fee movements, each conditioned on this cancellation winning. */
  async cancel(booking: BookingRecord, actor: { type: "invitee" | "operator" | "calendar_provider" | "system"; id?: string }, reason: string | undefined, now: string, emails: BookingEmail[], money: D1PreparedStatement[] = [], expectedOccurrenceId?: string) {
    if (booking.state === "cancelled") return booking;
    await this.binding.batch(this.cancellationStatements(booking, actor, reason, now, emails, money));
    return this.getById(booking.id);
  }

  async cancelWeeklySeries(input: { bookingId: string; tokenHash: string; now: string; members: Array<{ booking: BookingRecord; emails: BookingEmail[] }> }) {
    if (!input.members.length) return;
    const admission = seriesCancellationAdmission(input);
    await this.binding.batch(input.members.flatMap(({ booking, emails }) =>
      this.cancellationStatements(booking, { type: "invitee" }, undefined, input.now, emails, [], admission)));
  }

  private cancellationStatements(booking: BookingRecord, actor: { type: "invitee" | "operator" | "calendar_provider" | "system"; id?: string }, reason: string | undefined, now: string, emails: BookingEmail[], money: D1PreparedStatement[], admission: { sql: string; params: (string | number)[] } = { sql: "1", params: [] }) {
    const policy = actor.type === "invitee" ? inviteeChangePolicyPredicate({ bookingId: booking.id, action: "cancel", now }) : { sql: "1", params: [] };
    // Ordinary cancellation applies to the occurrence current at commit time.
    // A calendar action supplies its signed occurrence and can only cancel that one.
    return [
      this.binding.prepare(`UPDATE bookings SET state = 'cancelled', calendar_state = CASE WHEN calendar_required=0 THEN calendar_state WHEN imported=1 AND calendar_provider_event_id IS NULL THEN 'succeeded' ELSE 'pending' END, cancelled_at = ?, cancelled_reason = ?, updated_at = ? WHERE id = ? AND state IN ('confirmed', 'rescheduled') AND (? IS NULL OR current_occurrence_id = ?) AND ${policy.sql} AND ${admission.sql}`).bind(now, reason ?? null, now, booking.id, expectedOccurrenceId ?? null, expectedOccurrenceId ?? null, ...policy.params, ...admission.params),
      this.binding.prepare(`UPDATE booking_occurrences
        SET state = 'cancelled', closed_at = ?
        WHERE booking_id = ? AND is_current = 1
          AND EXISTS (SELECT 1 FROM bookings WHERE id = ? AND state = 'cancelled' AND cancelled_at = ?)`)
        .bind(now, booking.id, booking.id, now),
      this.binding.prepare(`UPDATE delivery_outbox
        SET state = 'failed', last_error_code = CASE
          WHEN kind = 'reminder' AND json_valid(payload_json) AND json_type(payload_json, '$.customReminder') = 'object'
          THEN 'booking_cancelled' ELSE 'superseded_occurrence' END, updated_at = ?
        WHERE booking_id = ? AND kind IN ('calendar_upsert', 'reminder')
          AND state = 'pending'
          AND EXISTS (SELECT 1 FROM bookings WHERE id = ? AND state = 'cancelled' AND cancelled_at = ?)`)
        .bind(now, booking.id, booking.id, now),
      this.binding.prepare(`INSERT INTO booking_history (id, booking_id, occurrence_id, action, actor_type, actor_id, previous_start_at, reason, created_at)
        SELECT ?, booking.id, occurrence.id, 'cancelled', ?, ?, occurrence.start_at, ?, ?
        FROM bookings booking JOIN booking_occurrences occurrence ON occurrence.id = booking.current_occurrence_id
        WHERE booking.id = ? AND booking.state = 'cancelled' AND booking.cancelled_at = ?
          AND NOT EXISTS (SELECT 1 FROM booking_history WHERE booking_id = booking.id AND action = 'cancelled')`)
        .bind(createId(), actor.type, actor.id ?? null, reason ?? null, now, booking.id, now),
      this.binding.prepare(`INSERT INTO delivery_outbox (id, kind, idempotency_key, booking_id, occurrence_id, request_id, payload_json, state, attempts, next_attempt_at, created_at, updated_at)
        SELECT ?, 'calendar_cancel', ? || occurrence.id || ':calendar-cancel', booking.id, occurrence.id, NULL,
          json_object('bookingId', booking.id, 'occurrenceId', occurrence.id), 'pending', 0, ?, ?, ?
        FROM bookings booking JOIN booking_occurrences occurrence ON occurrence.id = booking.current_occurrence_id
        WHERE booking.calendar_required = 1 AND (booking.imported = 0 OR booking.calendar_provider_event_id IS NOT NULL) AND booking.id = ? AND booking.state = 'cancelled' AND booking.cancelled_at = ?
        ON CONFLICT(idempotency_key) DO NOTHING`)
        .bind(createId(), `booking:${booking.id}:occurrence:`, now, now, now, booking.id, now),
      ...cancellationOutboxStatements(this.binding, booking.id, emails, now),
      ...restoreEntitlementStatements(this.binding,booking.id,now,actor.type!=="invitee"),
      closeCalendarConflicts(this.binding, booking.id, now),
      ...money,
    ];
  }

  async reschedule(input: {
    booking: BookingRecord;
    manageCapability?: { id: string; hash: string };
    nonceId: string;
    nonceHash: string;
    payloadHash: string;
    reason?: string;
    selection: BookingSelection;
    hostDate: string;
    hostTimezone: string;
    occupiedStartAt: string;
    occupiedEndAt: string;
    now: string;
    calendarPayload: Record<string, unknown> | undefined;
    emails: BookingEmail[];
  }): Promise<"rescheduled" | "slot_taken"> {
    const policy = inviteeChangePolicyPredicate({ bookingId: input.booking.id, action: "reschedule", now: input.now });
    const occurrenceId = createId();
    const nextSequence = input.booking.occurrence.sequence + 1;
    const hostId = input.booking.calendarFreeHostId ?? null;
    const holds = offeredHoldPredicate(input.occupiedStartAt, input.occupiedEndAt, undefined, hostId);
    const paid = paymentHoldPredicate(input.occupiedStartAt, input.occupiedEndAt, undefined, hostId);
    const approvalHold = approvalHoldPredicate(input.occupiedStartAt, input.occupiedEndAt, undefined, hostId);
    const limits = await new BookingLimits(this.binding).predicate(input.booking.eventTypeId!, input.hostTimezone, input.selection.startAt, input.selection.endAt, input.booking.inviteeEmail, input.booking.id, hostId);
    const current = await this.binding.prepare("SELECT group_capacity AS capacity FROM event_types WHERE id=?").bind(input.booking.eventTypeId).first<{ capacity: number | null }>();
    const group = groupClaimPredicate(input.booking.eventTypeId!, current?.capacity);
    const ledger = slotLedgerPredicate({ hostId, eventId: input.booking.eventTypeId!, startAt: input.selection.startAt, endAt: input.selection.endAt, occupiedStartAt: input.occupiedStartAt, occupiedEndAt: input.occupiedEndAt, excludedBookingId: input.booking.id });
    const statements: D1PreparedStatement[] = [
      this.binding.prepare(
        `INSERT INTO booking_occurrences (id, booking_id, sequence, start_at, end_at, occupied_start_at, occupied_end_at, host_date, state, is_current, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'current', 0, ?
         WHERE EXISTS (SELECT 1 FROM booking_nonces WHERE id = ? AND nonce_hash = ? AND consumed_at IS NULL AND expires_at > ? AND booking_id = ?)
           AND EXISTS (SELECT 1 FROM bookings WHERE id = ? AND state IN ('confirmed', 'rescheduled') AND current_occurrence_id = ?)
           AND ${group.sql} AND ${ledger.sql} AND NOT EXISTS (SELECT 1 FROM event_types et WHERE et.id = ? AND et.host_day_booking_limit IS NOT NULL AND (SELECT count(*) FROM booking_occurrences o JOIN bookings b ON b.id = o.booking_id WHERE o.is_current = 1 AND o.blocks_time = 1 AND b.state IN ('confirmed', 'rescheduled') AND b.calendar_free_host_id IS ? AND b.id <> ? AND o.host_date = ?) >= et.host_day_booking_limit) AND ${holds.sql} AND ${limits.sql} AND ${paid.sql} AND ${approvalHold.sql} AND ${policy.sql}`,
      ).bind(occurrenceId, input.booking.id, nextSequence, input.selection.startAt, input.selection.endAt, input.occupiedStartAt, input.occupiedEndAt, input.hostDate, input.now, input.nonceId, input.nonceHash, input.now, input.booking.id, input.booking.id, input.booking.occurrence.id, ...group.params, ...ledger.params, input.booking.eventTypeId, hostId, input.booking.id, input.hostDate, ...holds.params, ...limits.params, ...paid.params, ...approvalHold.params, ...policy.params),
      this.binding.prepare("UPDATE booking_occurrences SET state = 'rescheduled', is_current = 0, replaced_by_occurrence_id = ?, closed_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND booking_id = ?)").bind(occurrenceId, input.now, input.booking.occurrence.id, occurrenceId, input.booking.id),
      this.binding.prepare("UPDATE delivery_outbox SET state = 'failed', last_error_code = 'superseded_occurrence', updated_at = ? WHERE booking_id = ? AND occurrence_id = ? AND kind IN ('calendar_upsert', 'reminder') AND state = 'pending' AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND booking_id = ?)").bind(input.now, input.booking.id, input.booking.occurrence.id, occurrenceId, input.booking.id),
      this.binding.prepare("UPDATE booking_occurrences SET is_current = 1 WHERE id = ? AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND is_current = 0 AND state = 'rescheduled')").bind(occurrenceId, input.booking.occurrence.id),
      this.binding.prepare("UPDATE bookings SET state = 'rescheduled', current_occurrence_id = ?, invitee_timezone = ?, calendar_required = ?, calendar_state = 'pending', updated_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND is_current = 1)").bind(occurrenceId, input.selection.inviteeTimezone, input.calendarPayload ? 1 : 0, input.now, input.booking.id, occurrenceId),
      this.binding.prepare("UPDATE booking_presentation SET browser_timezone=?,updated_at=? WHERE booking_id=? AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id=? AND is_current=1)").bind(input.selection.inviteeTimezone, input.now, input.booking.id, occurrenceId),
      this.binding.prepare("INSERT INTO booking_history (id, booking_id, occurrence_id, action, actor_type, actor_id, previous_start_at, new_start_at, reason, created_at) SELECT ?, ?, ?, 'rescheduled', 'invitee', NULL, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND is_current = 1)").bind(createId(), input.booking.id, occurrenceId, input.booking.occurrence.startAt, input.selection.startAt, input.reason ?? null, input.now, occurrenceId),
      this.binding.prepare("UPDATE booking_manage_tokens SET expires_at = ?, updated_at = ? WHERE booking_id = ? AND rotated_at IS NULL AND invalidated_at IS NULL AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND is_current = 1)").bind(new Date(Date.parse(input.selection.startAt) + 90 * 86400000).toISOString(), input.now, input.booking.id, occurrenceId),
      ...this.replacementManageStatements(input.manageCapability, input.booking.id, occurrenceId, input.selection.startAt, input.now),
      ...outboxStatements(this.binding, input.booking.id, occurrenceId, input.calendarPayload ? { ...input.calendarPayload, occurrenceId } : undefined, input.emails, input.now),
      this.binding.prepare("UPDATE booking_nonces SET consumed_at = ?, payload_hash = ?, result_booking_id = ? WHERE id = ? AND nonce_hash = ? AND consumed_at IS NULL AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND is_current = 1)").bind(input.now, input.payloadHash, input.booking.id, input.nonceId, input.nonceHash, occurrenceId),
    ];
    const results = await this.binding.batch(statements);
    return results[0].meta.changes === 1 ? "rescheduled" : "slot_taken";
  }

  async rescheduleForOperator(input: {
    booking: BookingRecord;
    operatorId: string;
    manageCapability?: { previousTokenId: string | undefined; id: string; hash: string };
    reason?: string;
    selection: BookingSelection;
    hostDate: string;
    hostTimezone: string;
    occupiedStartAt: string;
    occupiedEndAt: string;
    now: string;
    calendarPayload: Record<string, unknown> | undefined;
    emails: BookingEmail[];
  }): Promise<"rescheduled" | "slot_taken"> {
    const occurrenceId = createId();
    const nextSequence = input.booking.occurrence.sequence + 1;
    const hostId = input.booking.calendarFreeHostId ?? null;
    const holds = offeredHoldPredicate(input.occupiedStartAt, input.occupiedEndAt, undefined, hostId);
    const paid = paymentHoldPredicate(input.occupiedStartAt, input.occupiedEndAt, undefined, hostId);
    const approvalHold = approvalHoldPredicate(input.occupiedStartAt, input.occupiedEndAt, undefined, hostId);
    const limits = await new BookingLimits(this.binding).predicate(input.booking.eventTypeId!, input.hostTimezone, input.selection.startAt, input.selection.endAt, input.booking.inviteeEmail, input.booking.id, hostId);
    const current = await this.binding.prepare("SELECT group_capacity AS capacity FROM event_types WHERE id=?").bind(input.booking.eventTypeId).first<{ capacity: number | null }>();
    const group = groupClaimPredicate(input.booking.eventTypeId!, current?.capacity);
    const ledger = slotLedgerPredicate({ hostId, eventId: input.booking.eventTypeId!, startAt: input.selection.startAt, endAt: input.selection.endAt, occupiedStartAt: input.occupiedStartAt, occupiedEndAt: input.occupiedEndAt, excludedBookingId: input.booking.id });
    const statements: D1PreparedStatement[] = [
      this.binding.prepare(
        `INSERT INTO booking_occurrences (id, booking_id, sequence, start_at, end_at, occupied_start_at, occupied_end_at, host_date, state, is_current, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'current', 0, ?
         WHERE EXISTS (
           SELECT 1 FROM booking_occurrences current
           JOIN bookings booking ON booking.id = current.booking_id
           WHERE current.id = ? AND current.is_current = 1 AND current.booking_id = ?
             AND booking.state IN ('confirmed', 'rescheduled')
         )
           AND (? = 0 OR COALESCE((SELECT id FROM booking_manage_tokens WHERE booking_id = ? AND rotated_at IS NULL AND invalidated_at IS NULL ORDER BY created_at DESC LIMIT 1), '') = ?)
           AND ${group.sql} AND ${ledger.sql} AND NOT EXISTS (SELECT 1 FROM event_types et WHERE et.id = ? AND et.host_day_booking_limit IS NOT NULL AND (SELECT count(*) FROM booking_occurrences o JOIN bookings b ON b.id = o.booking_id WHERE o.is_current = 1 AND o.blocks_time = 1 AND b.state IN ('confirmed', 'rescheduled') AND b.calendar_free_host_id IS ? AND b.id <> ? AND o.host_date = ?) >= et.host_day_booking_limit) AND ${holds.sql} AND ${limits.sql} AND ${paid.sql} AND ${approvalHold.sql}`,
      ).bind(occurrenceId, input.booking.id, nextSequence, input.selection.startAt, input.selection.endAt, input.occupiedStartAt, input.occupiedEndAt, input.hostDate, input.now, input.booking.occurrence.id, input.booking.id, input.manageCapability ? 1 : 0, input.booking.id, input.manageCapability?.previousTokenId ?? "", ...group.params, ...ledger.params, input.booking.eventTypeId, hostId, input.booking.id, input.hostDate, ...holds.params, ...limits.params, ...paid.params, ...approvalHold.params),
      this.binding.prepare("UPDATE booking_occurrences SET state = 'rescheduled', is_current = 0, replaced_by_occurrence_id = ?, closed_at = ? WHERE id = ? AND is_current = 1 AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND booking_id = ?)").bind(occurrenceId, input.now, input.booking.occurrence.id, occurrenceId, input.booking.id),
      this.binding.prepare("UPDATE delivery_outbox SET state = 'failed', last_error_code = 'superseded_occurrence', updated_at = ? WHERE booking_id = ? AND occurrence_id = ? AND kind IN ('calendar_upsert', 'reminder') AND state = 'pending' AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND booking_id = ?)").bind(input.now, input.booking.id, input.booking.occurrence.id, occurrenceId, input.booking.id),
      this.binding.prepare("UPDATE booking_occurrences SET is_current = 1 WHERE id = ? AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND state = 'rescheduled' AND is_current = 0)").bind(occurrenceId, input.booking.occurrence.id),
      this.binding.prepare("UPDATE bookings SET state = 'rescheduled', current_occurrence_id = ?, invitee_timezone = ?, calendar_required = ?, calendar_state = 'pending', updated_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND is_current = 1)").bind(occurrenceId, input.selection.inviteeTimezone, input.calendarPayload ? 1 : 0, input.now, input.booking.id, occurrenceId),
      this.binding.prepare("INSERT INTO booking_history (id, booking_id, occurrence_id, action, actor_type, actor_id, previous_start_at, new_start_at, reason, created_at) SELECT ?, ?, ?, 'rescheduled', 'operator', ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND is_current = 1)").bind(createId(), input.booking.id, occurrenceId, input.operatorId, input.booking.occurrence.startAt, input.selection.startAt, input.reason ?? null, input.now, occurrenceId),
      this.binding.prepare("UPDATE booking_manage_tokens SET expires_at = ?, updated_at = ? WHERE booking_id = ? AND rotated_at IS NULL AND invalidated_at IS NULL AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id = ? AND is_current = 1)").bind(new Date(Date.parse(input.selection.startAt) + 90 * 86400000).toISOString(), input.now, input.booking.id, occurrenceId),
      ...this.replacementManageStatements(input.manageCapability, input.booking.id, occurrenceId, input.selection.startAt, input.now),
      ...outboxStatements(this.binding, input.booking.id, occurrenceId, input.calendarPayload ? { ...input.calendarPayload, occurrenceId } : undefined, input.emails, input.now),
    ];
    const results = await this.binding.batch(statements);
    return results[0].meta.changes === 1 ? "rescheduled" : "slot_taken";
  }

  private replacementManageStatements(capability: { id: string; hash: string } | undefined, bookingId: string, occurrenceId: string, startAt: string, now: string) {
    if (!capability) return [];
    return [
      this.binding.prepare("UPDATE booking_manage_tokens SET rotated_at = ?, updated_at = ? WHERE booking_id = ? AND rotated_at IS NULL AND invalidated_at IS NULL AND EXISTS (SELECT 1 FROM bookings WHERE id = ? AND current_occurrence_id = ?)").bind(now, now, bookingId, bookingId, occurrenceId),
      this.binding.prepare("INSERT INTO booking_manage_tokens (id, booking_id, token_hash, expires_at, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ? AND current_occurrence_id = ?)").bind(capability.id, bookingId, capability.hash, new Date(Date.parse(startAt) + 90 * 86400000).toISOString(), now, now, bookingId, occurrenceId),
    ];
  }

  async eventDirectInvitationLinksEnabled(eventId: string) {
    const row = await this.binding.prepare("SELECT json_extract(templates_json,'$.invitationDirectLinksEnabled') AS enabled FROM event_correspondence WHERE event_type_id=?")
      .bind(eventId).first<{ enabled: number | null }>();
    return row?.enabled === 1;
  }

  async directInvitationLinksEnabled(bookingId: string, occurrenceId: string) {
    const row = await this.binding.prepare(`SELECT json_extract(COALESCE(current.templates_json,retained.templates_json),'$.invitationDirectLinksEnabled') AS enabled
      FROM bookings b LEFT JOIN event_correspondence current ON current.event_type_id=b.event_type_id
      LEFT JOIN booking_correspondence retained ON retained.booking_id=b.id
      WHERE b.id=? AND b.current_occurrence_id=?`).bind(bookingId, occurrenceId).first<{ enabled: number | null }>();
    return row?.enabled === 1;
  }

  async storedManageUrl(bookingId: string) {
    const rows = await this.binding.prepare("SELECT payload_json AS payload FROM delivery_outbox WHERE booking_id = ? AND json_extract(payload_json, '$.recipientRole') = 'invitee' ORDER BY updated_at DESC").bind(bookingId).all<{ payload: string }>();
    for (const row of rows.results) {
      const payload = JSON.parse(row.payload) as { manageUrl?: string; text?: string };
      const url = payload.manageUrl ?? /https?:\/\/[^\s]+\/manage\/[^\s]+/u.exec(payload.text ?? "")?.[0];
      if (url) return url;
    }
    return undefined;
  }

  async rotateManageToken(bookingId: string, tokenId: string, tokenHash: string, expiresAt: string, now: string, manageUrl?: string) {
    await this.binding.batch([
      this.binding.prepare("UPDATE booking_manage_tokens SET rotated_at = ?, updated_at = ? WHERE booking_id = ? AND rotated_at IS NULL AND invalidated_at IS NULL").bind(now, now, bookingId),
      this.binding.prepare("INSERT INTO booking_manage_tokens (id, booking_id, token_hash, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(tokenId, bookingId, tokenHash, expiresAt, now, now),
      ...(manageUrl ? [this.binding.prepare("UPDATE delivery_outbox SET payload_json = json_set(payload_json, '$.manageUrl', ?), updated_at = ? WHERE booking_id = ? AND json_extract(payload_json, '$.recipientRole') = 'invitee'").bind(manageUrl, now, bookingId)] : []),
    ]);
  }

  async getActiveManageTokenId(bookingId: string) {
    const record = await this.binding.prepare("SELECT id FROM booking_manage_tokens WHERE booking_id = ? AND rotated_at IS NULL AND invalidated_at IS NULL ORDER BY created_at DESC LIMIT 1").bind(bookingId).first<{ id: string }>();
    return record?.id;
  }
}

function answerStatements(binding: D1Database, bookingId: string, questions: BookingClaim["event"]["questions"], answers: BookingClaim["invitee"]["answers"], now: string) {
  return questions.flatMap((question) => {
    if (!question.key || answers[question.key] === undefined) return [];
    return [binding.prepare("INSERT INTO booking_answers (id, booking_id, question_key, question_label, question_kind, value_json, created_at, private_at_collection) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?)").bind(createId(), bookingId, question.key, question.label, question.kind, JSON.stringify(answers[question.key]), now, question.private ? 1 : 0, bookingId)];
  });
}
