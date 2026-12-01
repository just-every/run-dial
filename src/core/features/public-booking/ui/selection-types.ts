import type { PublicEventPayload, SelectionPayment } from "./types";
export type PublicSelection = { weeklySeriesAvailable?: true; approval?: {windowHours:number;allowedPaymentMethods?:Array<"card"|"link">;paymentMethodReason?:string}; guestLimit?: number; nonce: string; expiresAt: string; selection: { startAt: string; endAt: string; hostTimezone?: string; inviteeTimezone: string }; payment?: SelectionPayment };
export type BookingDetailsCapability = { nonce: string; startAt: string; inviteeTimezone: string };
export type PublicSelectionLookup = PublicSelection & { event: PublicEventPayload["eventType"]; host: PublicEventPayload["profile"]; payment?: SelectionPayment };
