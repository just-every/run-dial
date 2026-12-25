import type { ImportPlan } from '../../../../modules/import-kit/src/d1/index.ts';
import { stableId, type Row } from './model';
import { waitsFor } from './not-held';

const question={question_key:'imported_payment',question_label:'Paid before the move',question_kind:'textarea'},gone='The old service does not show this as paid any more, so it may have been refunded. Before: ';
/** What a later capture says was paid for a visit already here, and what Dial held until then. */
export type SeenPayment={bookingId:string;was:string|null;now:string};

const given=(value:unknown)=>typeof value==='number'||typeof value==='string'&&value.trim()?String(value):undefined;
/** What the old service says a client paid, empty when it says nothing. A file can leave out any part of it. */
export function sourcePayment(invitee:object){
 const payment=(invitee as {payment?:{successful?:unknown;amount?:unknown;currency?:unknown;provider?:unknown;external_id?:unknown}|null}).payment;
 if(payment?.successful!==true)return '';
 const amount=given(payment.amount),currency=given(payment.currency),reference=given(payment.external_id);
 const sum=amount&&currency?`${amount} ${currency}`:amount?`${amount} in a currency the old file does not name`:`an amount the old file does not name${currency?`, in ${currency}`:''}`;
 return `${sum} through ${given(payment.provider)??'a service the old file does not name'}, ${reference?`reference ${reference}`:'without a reference'}`;
}
/** The visit's record after a later capture, or undefined when that says nothing new. A payment once recorded is never just dropped. */
export function laterPayment(was:string|null,seen:string){
 const now=seen||(was===null||was.startsWith(gone)?was:gone+was);
 return now===null||now===was?undefined:now;
}
export const paymentAnswer=(uri:string,bookingId:string,paid:string,created:string):Row=>({id:stableId(`${uri}:payment`),booking_id:bookingId,...question,value_json:JSON.stringify(paid),created_at:created});

/** Each one is a record of its own in the plan, which leaves with the visit when the client is erased. */
export const paymentsIn=(plan:ImportPlan):SeenPayment[]=>plan.entries.flatMap(({source,erased})=>{
 const payment=(source.payload as {raw?:{payment?:{was:string|null;now:string}}}|null)?.raw?.payment,bookingId=waitsFor(source);
 return payment&&bookingId&&!erased?[{bookingId,...payment}]:[];
});
/** Write them on their visits, or put back what was there. A record that says something else by now stays. */
export function writePayments(db:D1Database,payments:SeenPayment[],back=false){
 const value=(paid:string|null)=>paid===null?null:JSON.stringify(paid);
 const items=JSON.stringify(payments.map(({bookingId,was,now})=>({id:stableId(`${bookingId}:payment`),booking:bookingId,before:value(back?now:was),after:value(back?was:now)})));
 const item="json_extract(item.value,'$.booking')=booking_answers.booking_id AND json_extract(item.value,'$.before')=booking_answers.value_json",key=question.question_key;
 return [
  db.prepare(`DELETE FROM booking_answers WHERE question_key=? AND EXISTS(SELECT 1 FROM json_each(?) item WHERE ${item} AND json_extract(item.value,'$.after') IS NULL)`).bind(key,items),
  db.prepare(`UPDATE booking_answers SET value_json=(SELECT json_extract(item.value,'$.after') FROM json_each(?) item WHERE ${item}) WHERE question_key=? AND EXISTS(SELECT 1 FROM json_each(?) item WHERE ${item})`).bind(items,key,items),
  db.prepare(`INSERT INTO booking_answers(id,booking_id,question_key,question_label,question_kind,value_json,created_at)
   SELECT json_extract(item.value,'$.id'),b.id,?,?,?,json_extract(item.value,'$.after'),b.created_at FROM json_each(?) item JOIN bookings b ON b.id=json_extract(item.value,'$.booking')
   WHERE json_extract(item.value,'$.before') IS NULL ON CONFLICT(booking_id,question_key) DO NOTHING`).bind(key,question.question_label,question.question_kind,items),
 ];
}
