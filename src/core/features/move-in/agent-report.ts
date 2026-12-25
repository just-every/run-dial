import type { ImportPlan } from '../../../../modules/import-kit/src/d1/index.ts';
import type { reportFromPlan } from './planning';
import type { SourceData } from './source';
import { stableId, type Accounting } from './model';
import { plannedOwners, schedulingUrl } from './facts';
import { paymentsIn } from './payments';
import type { PersonRef } from '../../shared/people-sql';

type Event=SourceData['scheduled_events'][number];
const instant=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
const held=(outcome:Accounting['bookingOutcome'])=>outcome==='severalInvitees'||outcome==='skippedEvent'||outcome==='overlapping'||outcome==='invalid';

/** Everybody still coming to a visit. Null when the files leave them out, as for a visit that Dial holds with a colleague. */
const clients=(invitees:SourceData['invitees']=[])=>invitees.filter(invitee=>invitee.status==='active'&&invitee.name).map(invitee=>invitee.name).join(', ')||null;

/** What an agent must act on, from the same plan and accounting a person reviews: who arrives and how,
 * every future booking Dial does not hold with the time to keep free, and what happens to each old link. */
export function agentReport(plan:ImportPlan,report:ReturnType<typeof reportFromPlan>,people:Array<PersonRef&{first:boolean}>){
 // Named only when the plan fills more than the first person's calendar.
 const owners=plannedOwners(plan),several=Object.keys(owners).length>0;
 const whose=(eventType:string|undefined)=>{const id=eventType===undefined?null:owners[eventType]??null,person=people.find(item=>id?item.id===id:item.first);return several&&person?{person:{id:person.id,handle:person.handle,name:person.name}}:{};};
 const entries=plan.entries.filter(entry=>!entry.erased).map(entry=>({entry,...entry.source.payload as {accounting?:Accounting[];raw?:{event?:Event&{name:string|null;slug?:string|null};invitees?:SourceData['invitees']}}}));
 const bookings=entries.filter(({entry})=>entry.source.kind==='booking').map(({accounting,raw})=>({raw:raw?.event,client:clients(raw?.invitees),item:accounting?.[0]})).filter(({item})=>item);
 const eventTypes=entries.filter(({entry,accounting})=>entry.source.kind==='event'&&accounting?.length).map(({entry,accounting=[],raw})=>{
  const type=accounting.find(item=>item.kind==='eventTypes'),arrives=entry.effects.length>0;
  return {eventTypeId:arrives?stableId(entry.source.sourceId):null,sourceId:entry.source.sourceId,...whose(entry.source.sourceId),title:type?.name??'',oldLink:schedulingUrl(raw?.event),
   arrives:arrives?'draft' as const:'not_moved' as const,why:type?.reason??'',
   check:!arrives?[]:accounting.filter(item=>item!==type&&item.outcome!=='imported'&&(item.kind!=='settings'||item.name==='price'||item.reason.includes('The source held'))).map(item=>`${item.kind}: ${item.name}. ${item.reason}`).slice(0,30)};
 });
 const arriving=bookings.filter(({item})=>item!.bookingOutcome==='toImport');
 const fills=!several?[]:people.flatMap(person=>{const mine=(eventType:string|undefined)=>(eventType===undefined?null:owners[eventType]??null)===(person.first?null:person.id);
  const own={bookings:arriving.filter(({raw})=>mine(raw?.event_type)).length,eventTypes:eventTypes.filter(type=>type.arrives==='draft'&&mine(type.sourceId)).length};
  return own.bookings||own.eventTypes?[{person:{id:person.id,handle:person.handle,name:person.name},...own}]:[];});
 const {read,toImport,past,cancelled,movedAtSource}=report.bookingCounts;
 return {fingerprint:report.fingerprint,mode:report.mode,state:report.state,capturedAt:report.capturedAt,reviewedAt:report.asOf,
  host:{sourceName:report.sourceUser.name,sourceTimezone:report.sourceUser.timezone,dialTimezone:report.hostZone,note:report.items.find(item=>item.kind==='profile')?.reason??'Already here.'},
  ...(several?{fills}:{}),alreadyHere:report.alreadyHere,
  bookings:{read,arriving:toImport,notHeld:bookings.filter(({item})=>held(item!.bookingOutcome)).length,past,cancelled,movedAtSource},
  // Every payment that applying writes, also on a visit whose difference is settled and so not listed below.
  paymentsToWrite:paymentsIn(plan).length,
  // Each future booking of the source that Dial will not hold. The old scheduler still serves these people.
  notHeld:bookings.filter(({item})=>held(item!.bookingOutcome)).map(({raw,client,item})=>{
   const member=raw?.event_memberships?.[0];
   return {bookingId:raw?stableId(raw.uri):null,...whose(raw?.event_type),client,title:raw?.name??item!.name,startAt:instant(raw?.start_time),endAt:instant(raw?.end_time),keepFreeFrom:instant(member?.buffered_start_time)??instant(raw?.start_time),keepFreeUntil:instant(member?.buffered_end_time)??instant(raw?.end_time),people:raw?.invitees_counter?.active??null,why:item!.reason};
  }),
  arrivingChanged:bookings.filter(({item})=>item!.outcome==='changed').map(({raw,client,item})=>({bookingId:raw?stableId(raw.uri):null,...whose(raw?.event_type),startAt:instant(raw?.start_time),client,title:raw?.name??item!.name,note:item!.reason})),
  eventTypes,differences:report.differences.filter(item=>!item.resolved),
  notInTheFiles:['The price and refund terms of each paid event type','Buffers, notice, booking horizon and daily limits of each event type','Reminder, confirmation and follow-up messages','Anyone who asked not to be contacted'],
 };
}
