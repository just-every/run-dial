import type { SourceData } from './source';
import { stableId } from './model';
import { noAddressSql } from '../../shared/no-address';
import { sourceClient } from './source-client';
import { laterPayment, sourcePayment, type SeenPayment } from './payments';
import type { differenceKinds } from './report-schema';

export type DifferenceKind=typeof differenceKinds[number];
/** An imported booking as Dial holds it now, with the times it was imported at. */
export type ImportedBooking={id:string;state:string;startAt:string;originalStartAt:string;originalEndAt:string;inviteeEmail:string;/** The reference they moved in under, when they have given an address since. */references:string;/** What Dial has as paid before the move. */paid:string|null};
/** Opaque Dial booking ids and source instants only: no personal data in the plan. */
export type SourceDifference={bookingId:string;kind:DifferenceKind;sourceStartAt:string|null;sourceEndAt:string|null};

/** The bookings that came with one old account: a capture of another account says nothing about them. */
export async function importedBookings(db:D1Database,account:string):Promise<ImportedBooking[]>{
 return (await db.prepare(`SELECT b.id,b.state,b.invitee_email AS inviteeEmail,current.start_at AS startAt,original.start_at AS originalStartAt,original.end_at AS originalEndAt,
   (SELECT json_group_array(known.email) FROM client_aliases given JOIN client_aliases known ON known.client_id=given.client_id WHERE given.email=b.invitee_email_folded AND ${noAddressSql('known.email')}) AS "references",
   (SELECT json_extract(a.value_json,'$') FROM booking_answers a WHERE a.booking_id=b.id AND a.question_key='imported_payment') AS paid
  FROM move_in_targets t JOIN bookings b ON b.id=t.id
  JOIN booking_occurrences current ON current.id=b.current_occurrence_id
  JOIN booking_occurrences original ON original.booking_id=b.id AND original.sequence=0
  WHERE t.kind='booking' AND NOT EXISTS (SELECT 1 FROM ik_provenance p JOIN move_in_captures c ON c.job_id=p.job_id JOIN move_in_captures other ON other.source_handle=c.source_handle AND other.mode='first'
   WHERE p.destination='dial' AND p.target_kind='booking' AND p.target_id=b.id AND p.reversed=0 AND c.source_handle<>?) ORDER BY current.start_at,b.id`).bind(account).all<ImportedBooking>()).results;
}

const iso=(value:string)=>new Date(value).toISOString();
const field=(row:object,key:string)=>(row as Record<string,unknown>)[key];

/** Compare every still-future imported booking with a newer capture. Nothing is
 * changed here; a source reschedule (the old event cancelled with a rescheduled
 * invitee pointing at a new event) is one move, not a new booking. */
export function sourceDifferences(data:SourceData,imported:ImportedBooking[],asOf:string){
 const byId=new Map(data.scheduled_events.map(event=>[stableId(event.uri),event]));
 const eventsByUri=new Map(data.scheduled_events.map(event=>[event.uri,event]));
 const inviteesByUri=new Map(data.invitees.map(invitee=>[invitee.uri,invitee]));
 const rescheduleTargets=new Set<string>(),differences:SourceDifference[]=[],payments:Array<SeenPayment&{raw:SourceData['scheduled_events'][number]}>=[];
 /** Follow every reschedule to the event that still stands, since a person can move more than once. */
 const movedTo=(raw:SourceData['scheduled_events'][number])=>{
  const seen=new Set<string>();let event:typeof raw|undefined=raw;
  while(event&&!seen.has(event.uri)){
   seen.add(event.uri);const current:string=event.uri,invitees:SourceData['invitees']=data.invitees.filter(invitee=>invitee.event===current);
   if(event.status==='active'&&invitees.some(invitee=>invitee.status==='active'))return event===raw?undefined:event;
   const next:SourceData['invitees'][number]|undefined=invitees.map(invitee=>field(invitee,'rescheduled')===true&&typeof field(invitee,'new_invitee')==='string'?inviteesByUri.get(field(invitee,'new_invitee') as string):undefined).find(Boolean);
   event=next&&eventsByUri.get(next.event);
  }
  return undefined;
 };
 for(const booking of imported){
  if(!['confirmed','rescheduled'].includes(booking.state))continue;
  const add=(kind:DifferenceKind,start:string|null=null,end:string|null=null)=>differences.push({bookingId:booking.id,kind,sourceStartAt:start&&iso(start),sourceEndAt:end&&iso(end)});
  const raw=byId.get(booking.id),ahead=(start:string)=>Date.parse(start)>Date.parse(asOf);
  const moved=raw&&movedTo(raw),known=[booking.inviteeEmail.trim().toLowerCase(),...JSON.parse(booking.references) as string[]];
  // A visit that is over can still be billed, so its payment is read too. One that moved can leave it on the old event.
  if(raw){
   const payers=[moved,raw].flatMap(event=>{if(!event)return [];const all=data.invitees.filter(invitee=>invitee.event===event.uri),coming=all.filter(invitee=>invitee.status==='active'),people=coming.length?coming:all;return people.find(invitee=>known.includes(sourceClient(invitee,event).toLowerCase()))??(people.length===1?people:[]);});
   const now=payers.length?laterPayment(booking.paid,payers.map(sourcePayment).find(Boolean)??''):undefined;
   if(now!==undefined)payments.push({raw,bookingId:booking.id,was:booking.paid,now});
  }
  // One person moved is one booking, even after Dial's own time for it has passed.
  if(moved&&(ahead(booking.startAt)||ahead(moved.start_time))){rescheduleTargets.add(moved.uri);add('moved',moved.start_time,moved.end_time);continue;}
  if(!ahead(booking.startAt))continue;
  if(!raw){add('missing');continue;}
  const active=data.invitees.filter(invitee=>invitee.event===raw.uri&&invitee.status==='active');
  if(raw.status!=='active'||!active.length){add('cancelled');continue;}
  if(iso(raw.start_time)!==iso(booking.originalStartAt)||iso(raw.end_time)!==iso(booking.originalEndAt)){add('moved',raw.start_time,raw.end_time);continue;}
  add(active.length!==1||!known.includes(sourceClient(active[0],raw).toLowerCase())?'invitee_changed':'unchanged');
 }
 return {differences,rescheduleTargets,payments};
}
