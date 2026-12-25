import { stableId, type Row } from './model';

const question={question_key:'imported_payment',question_label:'Paid before the move',question_kind:'textarea'};

const given=(value:unknown)=>typeof value==='number'||typeof value==='string'&&value.trim()?String(value):undefined;
/** What the old service says a client paid, empty when it says nothing. A file can leave out any part of it. */
export function sourcePayment(invitee:object){
 const payment=(invitee as {payment?:{successful?:unknown;amount?:unknown;currency?:unknown;provider?:unknown;external_id?:unknown}|null}).payment;
 if(payment?.successful!==true)return '';
 const amount=given(payment.amount),currency=given(payment.currency),reference=given(payment.external_id);
 const sum=amount&&currency?`${amount} ${currency}`:amount?`${amount} in a currency the old file does not name`:`an amount the old file does not name${currency?`, in ${currency}`:''}`;
 return `${sum} through ${given(payment.provider)??'a service the old file does not name'}, ${reference?`reference ${reference}`:'without a reference'}`;
}
export const paymentAnswer=(uri:string,bookingId:string,paid:string,created:string):Row=>({id:stableId(`${uri}:payment`),booking_id:bookingId,...question,value_json:JSON.stringify(paid),created_at:created});
