import type { SourceDifference } from './differences';
import type { SeenPayment } from './payments';
import type { difference } from './report-schema';
import type { z } from 'zod';

export type Difference=z.infer<typeof difference>;
type Live={id:string;name:string;state:string;startAt:string;originalStartAt:string;paid:string|null};
const needsDecision=(kind:string)=>kind!=='unchanged';

/** Each difference with the booking as Dial holds it now. A difference is resolved
 * by an operator decision (keep or release), an ordinary Dial cancellation, or an
 * ordinary reschedule to the source time. A payment needs no decision: the catch-up writes
 * it on the visit when it is applied. Erased bookings are not listed. */
export async function describeDifferences(db:D1Database,compared:Array<SourceDifference&{decision?:'kept'|'released'|null}>,payments:SeenPayment[]=[]):Promise<Difference[]>{
 // A visit that is over is compared for its payment alone.
 const listed=new Set(compared.map(item=>item.bookingId)),items=[...compared,...payments.filter(item=>!listed.has(item.bookingId)).map(({bookingId})=>({bookingId,kind:'unchanged' as const,sourceStartAt:null,sourceEndAt:null,decision:null}))];
 if(!items.length)return [];
 const live=new Map((await db.prepare(`SELECT b.id,b.invitee_name AS name,b.state,current.start_at AS startAt,original.start_at AS originalStartAt,
   (SELECT json_extract(a.value_json,'$') FROM booking_answers a WHERE a.booking_id=b.id AND a.question_key='imported_payment') AS paid
  FROM bookings b JOIN booking_occurrences current ON current.id=b.current_occurrence_id
  JOIN booking_occurrences original ON original.booking_id=b.id AND original.sequence=0
  WHERE b.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(items.map(item=>item.bookingId))).all<Live>()).results.map(row=>[row.id,row]));
 return items.flatMap(item=>{
  const booking=live.get(item.bookingId);if(!booking)return [];
  const payment=payments.find(({bookingId})=>bookingId===item.bookingId),kind=payment&&item.kind==='unchanged'?'payment_changed':item.kind;
  const decision=item.decision??(booking.state==='cancelled'?'cancelled':item.kind==='moved'&&item.sourceStartAt===booking.startAt?'rescheduled':kind==='payment_changed'&&payment?.now===booking.paid?'recorded':null);
  return [{bookingId:item.bookingId,name:booking.name,kind,startAt:booking.startAt,originalStartAt:booking.originalStartAt,sourceStartAt:item.sourceStartAt,decision,resolved:!needsDecision(kind)||decision!==null,...(payment?{payment:{dial:payment.was,source:payment.now}}:{})}];
 });
}

/** The newest catch-up of each old account. Two people's accounts are caught up one after the other, and both stay open. */
export async function latestCatchUps(db:D1Database){
 return (await db.prepare(`SELECT c.job_id AS jobId,c.captured_at AS capturedAt,c.as_of AS asOf FROM move_in_captures c WHERE c.mode='catch_up'
  AND NOT EXISTS(SELECT 1 FROM move_in_captures n WHERE n.mode='catch_up' AND n.source_handle=c.source_handle AND (n.recorded_at>c.recorded_at OR n.recorded_at=c.recorded_at AND n.rowid>c.rowid))
  ORDER BY c.recorded_at DESC,c.rowid DESC`).all<{jobId:string;capturedAt:string|null;asOf:string}>()).results;
}

export async function storedDifferences(db:D1Database,jobId:string,payments:SeenPayment[]=[]){
 const rows=(await db.prepare('SELECT booking_id AS bookingId,kind,source_start_at AS sourceStartAt,source_end_at AS sourceEndAt,decision FROM move_in_differences WHERE job_id=? ORDER BY rowid').bind(jobId).all<SourceDifference&{decision:'kept'|'released'|null}>()).results;
 return describeDifferences(db,rows,payments);
}
