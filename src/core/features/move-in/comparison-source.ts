import { stored } from '../../../../modules/import-kit/src/d1/jobs.ts';
import type { D1ImportContext, ImportPlan } from '../../../../modules/import-kit/src/d1/index.ts';
import { datePlus, firstInstantOfHostDate, hostDateForInstant } from '../availability';
import { EventTypesRepository } from '../event-types';
import { hostDateSchema } from '../../shared/scheduling';
import { captureFacts, plannedOwners } from './facts';
import { reviewedRecords } from './catch-up';
import type { PlannedOwners } from './owners';
import { mapEvent } from './map-events';
import { ownName } from './not-held';
import { stableId, type Accounting, type Choices } from './model';
import { readSavedFiles, type SavedFile, type SourceData } from './source';
import type { EventRules, History, Period } from './comparison';

/** `person` is the id or handle of whose bookings to compare; without it they are the first person's. */
export type ComparedRange={fromDate?:string;throughDate?:string;person?:string};
const maxDays=92,dayMs=86400000;

/** Whole host days, by default the last full calendar month. The end never passes the present: only what is over compares. */
export function comparedPeriod({fromDate,throughDate}:ComparedRange,zone:string,now:Date):Period{
 const today=hostDateForInstant(now.toISOString(),zone),lastMonthEnd=datePlus(`${today.slice(0,7)}-01`,-1);
 const first=fromDate??(throughDate?`${throughDate.slice(0,7)}-01`:`${lastMonthEnd.slice(0,7)}-01`),last=throughDate??(fromDate?datePlus(fromDate,30):lastMonthEnd);
 for(const date of [first,last])if(!hostDateSchema.safeParse(date).success)throw new Error('Choose dates as YYYY-MM-DD.');
 const days=(Date.parse(last)-Date.parse(first))/dayMs+1;
 if(days<1||days>maxDays)throw new Error(`Choose a period of 1 to ${maxDays} days that ends on or after its start.`);
 if(first>today)throw new Error('Choose a period that has already begun: this looks at what is past.');
 const from=firstInstantOfHostDate(first,zone),end=firstInstantOfHostDate(datePlus(last,1),zone);
 if(!from||!end)throw new Error('These dates do not exist in the host’s time zone.');
 return {from:from.toISOString(),to:(end<now?end:now).toISOString(),fromDate:first,throughDate:last};
}

type Raw={event?:Record<string,unknown>&{uri?:string};schedules?:SourceData['event_availability'];invitees?:SourceData['invitees'];choices?:Choices;sourceUser?:{name:string;timezone:string;slug:string}};
/** A first capture keeps its exact files; a catch-up, one that shares records with another account, or one with somebody
 * erased, keeps only its reviewed records. */
async function captured(plan:ImportPlan):Promise<{data:SourceData;unjudged:string[]}>{
 const {artifacts}=plan.source,{mode}=captureFacts(plan);
 if(mode==='first'&&artifacts.length&&artifacts.every(item=>item.name!==reviewedRecords&&item.original?.status==='available')){
  const files:SavedFile[]=artifacts.map(item=>({name:item.name,bytes:Uint8Array.from(atob((item.original as {base64:string}).base64),char=>char.charCodeAt(0))}));
  const {data,losses}=await readSavedFiles(files);return {data,unjudged:losses.filter(loss=>loss.field==='$booking').map(loss=>loss.sourceId)};
 }
 const data:SourceData={user:[],event_types:[],schedules:[],event_availability:[],scheduled_events:[],invitees:[]},unjudged:string[]=[];
 for(const {source,erased} of plan.entries){
  if(erased)continue;
  const {raw={},accounting=[]}=source.payload as unknown as {raw?:Raw;accounting?:Accounting[]};
  if(source.kind==='profile')data.user.push(raw as unknown as SourceData['user'][number]);
  if(source.kind==='event'){data.event_types.push(raw.event as unknown as SourceData['event_types'][number]);data.event_availability.push(...raw.schedules??[]);}
  if(source.kind==='booking'){
   // A time still to be settled is saved without the person or the day it was booked.
   data.scheduled_events.push({location:{},event_guests:[],event_memberships:[],created_at:'',...raw.event} as unknown as SourceData['scheduled_events'][number]);
   data.invitees.push(...raw.invitees??[]);if(accounting.some(item=>item.name==='$booking'))unjudged.push(ownName(source.sourceId));
  }
 }
 return {data,unjudged};
}

/** Every capture this owner has saved and not taken back, read as one history: a newer one adds to and corrects an older one.
 * `person` is the added person it is read for, null for the first person: their own account's captures say when it was last seen. */
export async function savedHistory(db:D1Database,context:D1ImportContext,person:string|null):Promise<History&{choices:Choices;owners:PlannedOwners}|undefined>{
 const jobs=(await db.prepare("SELECT id FROM ik_jobs WHERE principal_id=? AND destination=? AND namespace=? AND state NOT IN ('undone','undoing','rolled_back','rolling_back') ORDER BY rowid").bind(context.authorization.principalId,context.destination,context.namespace).all<{id:string}>()).results;
 if(!jobs.length)return undefined;
 const user:SourceData['user']=[],seenAt=new Map<string,string>(),unjudged=new Set<string>(),events=new Map<string,SourceData['event_types'][number]>(),schedules=new Map<string,SourceData['schedules'][number]>(),hours=new Map<string,SourceData['event_availability'][number]>(),bookings=new Map<string,SourceData['scheduled_events'][number]>(),invitees=new Map<string,SourceData['invitees'][number]>();
 let capturedAt:string|null=null,lastSeen:string|null=null,choices:Choices={},owners:PlannedOwners={},erased=0,zone:string|undefined;
 for(const {id} of jobs){
  const {plan}=await stored(id,context),facts=captureFacts(plan),{data,unjudged:odd}=await captured(plan),seen=facts.capturedAt??facts.asOf;
  const metadata=plan.entries.find(entry=>entry.source.kind==='metadata')?.source.payload as {raw?:Raw&{zone?:string}}|undefined;
  // The zone chosen for a move is the first person's. Everybody else's is on their own profile.
  if(!facts.person)zone??=metadata?.raw?.zone;choices={...choices,...metadata?.raw?.choices,...(facts.person?{zone:choices.zone}:{})};owners={...owners,...plannedOwners(plan)};erased+=plan.entries.filter(entry=>entry.erased).length;lastSeen=seen||lastSeen;if(facts.person===person)capturedAt=seen||capturedAt;
  for(const account of data.user)if(!user.some(item=>item.uri===account.uri))user[facts.person?'push':'unshift'](account);
  for(const row of data.event_types)events.set(row.uri,row);for(const row of data.schedules)schedules.set(row.uri,row);for(const row of data.event_availability)hours.set(row.event_type,row);
  for(const row of data.scheduled_events)if(row.created_at||!bookings.has(row.uri)){bookings.set(row.uri,row);if(seen)seenAt.set(row.uri,seen);}
  for(const row of data.invitees)invitees.set(row.uri,row);for(const uri of odd)unjudged.add(uri);
  // What the newer capture says of a visit saved earlier.
  const known=new Map([...bookings.values()].map(row=>[stableId(row.uri),row])),elsewhere=new Set(data.scheduled_events.map(row=>new Date(row.start_time).getTime()));
  for(const {bookingId,kind,sourceStartAt,sourceEndAt} of facts.differences){
   const row=known.get(bookingId);if(!row)continue;
   if(kind==='cancelled'||kind==='moved'&&sourceStartAt&&elsewhere.has(Date.parse(sourceStartAt)))bookings.set(row.uri,{...row,status:'canceled'});
   else if(kind==='moved'&&sourceStartAt&&sourceEndAt)bookings.set(row.uri,{...row,start_time:sourceStartAt,end_time:sourceEndAt});
   else if(kind==='unchanged'&&seen)seenAt.set(row.uri,seen);
  }
 }
 if(!user.length)user.push({uri:'https://schedule.invalid/user',name:'',slug:'',timezone:zone??'UTC'});
 return {choices:{...choices,zone:choices.zone??zone},owners,capturedAt:capturedAt??lastSeen,erased,saved:true,seenAt,unjudged,
  data:{user,event_types:[...events.values()],schedules:[...schedules.values()],event_availability:[...hours.values()],scheduled_events:[...bookings.values()],invitees:[...invitees.values()]}};
}

const allDay=Array.from({length:7},(_,weekday)=>({weekday,startMinute:0,endMinute:1440}));
/** Each old event type as Dial holds it now, or else as a move would bring it in. */
export async function comparedRules(db:D1Database,data:SourceData,choices:Choices,zone:string,period:Period){
 const repository=new EventTypesRepository(db),rules=new Map<string,EventRules>(),ids:string[]=[];
 const first=datePlus(period.fromDate,-2),days=Math.round((Date.parse(period.throughDate)-Date.parse(period.fromDate))/dayMs)+5,asOf=new Date(Date.parse(period.from)-2*dayMs).toISOString();
 for(const raw of data.event_types){
  // Mapped as of the period, so that a day closed in it is still closed.
  const mapped=mapEvent(raw,data,choices,{slugs:[],existing:new Set()},zone,asOf),tables=mapped.value?.tables,row=tables?.event_types[0],here=await repository.get(mapped.id);
  const base={title:here?.title??raw.name??'Booking',hoursKnown:false,starting:!here};
  const mappedOverrides=(tables?.availability_date_overrides??[]).map(override=>({hostDate:String(override.host_date),mode:override.mode as 'open'|'closed',
   windows:tables!.availability_date_override_windows.filter(window=>window.override_id===override.id).map(window=>({startMinute:Number(window.start_minute),endMinute:Number(window.end_minute)}))}));
  if(!here&&!row){rules.set(raw.uri,{...base,missing:`Dial does not bring this event type in: ${mapped.accounting[0]?.reason??'it is not supported.'}`,durations:{durationMinutes:raw.duration},input:emptyInput(zone)});continue;}
  ids.push(mapped.id);
  const current=here?await repository.effectiveDateOverrides(mapped.id,first,days):[],own=new Set(current.map(item=>item.hostDate));
  const windows=here?.availability??tables!.recurring_availability_windows.map(window=>({weekday:Number(window.weekday),startMinute:Number(window.start_minute),endMinute:Number(window.end_minute)}));
  const overrides=[...current,...mappedOverrides.filter(item=>!own.has(item.hostDate))],hoursKnown=windows.length>0||overrides.some(item=>item.mode==='open');
  const value=(key:string)=>Number(row![key]);
  rules.set(raw.uri,{...base,hoursKnown,...(here?.requestOnly?{missing:'In Dial this event type only takes requests.'}:{}),
   durations:here??{durationMinutes:raw.duration,durationOptionsMinutes:JSON.parse(String(row!.duration_options_json)) as number[]},
   input:{hostTimeZone:zone,calendarBusy:[],recurringWindows:hoursKnown?windows:allDay,overrides:hoursKnown?overrides:[],constraints:here
    ?{durationMinutes:here.durationMinutes,slotIncrementMinutes:hoursKnown?here.slotIncrementMinutes:1,minimumNoticeMinutes:here.minimumNoticeMinutes,bookingHorizonDays:here.bookingHorizonDays,bookingHorizonMode:here.bookingHorizonMode,bookingStartDate:here.bookingStartDate,bookingEndDate:here.bookingEndDate,beforeBufferMinutes:here.beforeBufferMinutes,afterBufferMinutes:here.afterBufferMinutes,hostDayBookingLimit:here.hostDayBookingLimit,eventTypeId:here.id,groupCapacity:here.groupCapacity}
    :{durationMinutes:raw.duration,slotIncrementMinutes:hoursKnown?value('slot_increment_minutes'):1,minimumNoticeMinutes:value('minimum_notice_minutes'),bookingHorizonDays:value('booking_horizon_days'),beforeBufferMinutes:value('before_buffer_minutes'),afterBufferMinutes:value('after_buffer_minutes'),hostDayBookingLimit:null,eventTypeId:mapped.id}}});
 }
 const limited=await db.prepare("SELECT 1 FROM booking_limit_policies WHERE scope='host' OR scope IN (SELECT value FROM json_each(?)) LIMIT 1").bind(JSON.stringify(ids)).first();
 return {rules,otherLimits:Boolean(limited)};
}
const emptyInput=(zone:string):EventRules['input']=>({hostTimeZone:zone,calendarBusy:[],recurringWindows:[],overrides:[],constraints:{durationMinutes:0,slotIncrementMinutes:15,minimumNoticeMinutes:0,bookingHorizonDays:0,beforeBufferMinutes:0,afterBufferMinutes:0,hostDayBookingLimit:null}});
