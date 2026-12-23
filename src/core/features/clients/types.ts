import type { BookingRecord } from "../bookings";

export type ClientList = { clients: Array<{ email: string; name: string; bookingCount: number; phone?: string | null; remindersOffAt?: string }>; totalCount: number };
export type ClientBooking = {
  id: string; name: string; email: string; eventTitle: string; eventTypeId: string | null;
  state: BookingRecord["state"]; startAt: string; endAt: string; hostTimezone: string; inviteeTimezone: string;
  answers: BookingRecord["answers"]; attendance: BookingRecord["attendance"];
  payment: BookingRecord["payment"] | null; customFields: Array<{ id: string; label: string; value: string | boolean | null }> | null;
};
export type ClientHistory = { email: string; phone: string | null; remindersOffAt: string | null; name: string; aliases: string[]; notes: Array<{id:string;body:string;operatorId:string;author:string;createdAt:string}>; fields: Array<{id:string;label:string;value:string}>; totalCount: number; bookings: ClientBooking[] };
