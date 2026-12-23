import { z } from "zod";
import { nativeHostBooking } from "./delegation";

/** Where a request came from: the ticket, conversation or call note, as the tool that holds it names it. Never what it says. */
export const bookingMessageSchema = z.object({
  reference: z.string().trim().min(1).max(200).regex(/^[!-~]+$/, "Use the conversation's id, without spaces."),
  link: z.string().max(2000).regex(/^https:\/\/[^\s@]+$/, "Use an https link without sign-in details.").refine(URL.canParse, "Use a complete https link.").optional(),
}).strict();
export type BookingMessage = z.output<typeof bookingMessageSchema>;

const reference = "json_extract(h.message_json,'$.reference')";
/** The booking a message already made, whatever has happened to it since. */
const madeFrom = `SELECT h.booking_id AS id FROM booking_history h JOIN bookings b ON b.id=h.booking_id
  WHERE h.message_json IS NOT NULL AND ${reference}=? AND h.action='created' AND ${nativeHostBooking}`;
export function bookingMadeFrom(db: D1Database, message: BookingMessage) {
  return db.prepare(`${madeFrom} LIMIT 1`).bind(message.reference).first<string>("id");
}
/** Part of the winning statement, so two agents reading one message cannot both book it. */
export function messageGuard(message: BookingMessage | undefined) {
  return message ? { sql: `NOT EXISTS (${madeFrom})`, params: [message.reference] } : { sql: "1", params: [] };
}
export const messageValue = (message: BookingMessage | undefined) => message ? JSON.stringify(message) : null;

/** Finds what a conversation led to, including its further visits, which add # and a name to the reference. */
export const messageSearchSql = `EXISTS (SELECT 1 FROM booking_history h WHERE h.booking_id=b.id AND h.message_json IS NOT NULL
  AND (${reference}=? OR substr(${reference},1,length(?)+1)=?||'#'))`;
