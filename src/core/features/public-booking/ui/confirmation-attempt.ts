import type { BookingPreferences } from "../../locales/client";
import type { Answers } from "./answer-retention";
import type { Attribution } from "./link-context";
export type ConfirmationInput = { preferences?: BookingPreferences; redemption?: { code?: string }; guests?: string[]; clickIds?: { gclid?: string; li_fat_id?: string }; embedded?: boolean; nonce: string; startAt: string; inviteeTimezone: string; name: string; email: string; answers: Answers; attribution?: Attribution; locationId?: string; locationInput?: string; link?: string; routeToken?: string; cardConsent?: { accepted: boolean; version: string }; billingAddress?: { line1: string; city: string; state: string; postalCode: string; country: "US" }; shownPriceCents?: number; shownPaymentCents?: number; shownTaxCents?: number };
/** Keep an uncertain confirmation byte-equivalent even if current questions change. */
export class ConfirmationAttempt<Input = ConfirmationInput> {
  private input?: Input;
  private uncertain = false;
  begin(input: Input) {
    this.input ??= structuredClone(input);
    return structuredClone(this.input);
  }
  unknown() { this.uncertain = true; }
  refuse(status: number, code?: string) {
    const knownRefusal = status >= 400 && status < 500 && code !== undefined && ["credit_remainder_below_minimum", "credit_not_found", "credit_not_active", "credit_expired", "credit_balance_insufficient", "credit_payment_terms_unsupported", "membership_unpaid", "invalid_duration", "invalid_answers", "invalid_routing_handoff", "card_consent_required", "billing_address_required", "tax_changed", "payment_terms_changed", "booking_nonce_not_found", "booking_nonce_expired", "booking_unavailable", "slot_taken", "slot_unavailable", "series_times_changed", "recurring_preview_unsupported", "invalid_weekly_time", "rate_limited", "invalid_request", "event_not_available"].includes(code);
    if (this.uncertain || !knownRefusal) { this.unknown(); return false; }
    this.input = undefined;
    return true;
  }
  get pending() { return this.input !== undefined; }
}
