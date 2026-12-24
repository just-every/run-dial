import { evaluateSlot, exclusionLabel, hostDateForInstant, listAvailableSlots, zonedParts, type AvailableSlot, type InternalClaim, type SlotEngineInput, type SlotExclusion } from '../availability';
import { resolveEventDuration } from '../../shared/event-duration';
import { isInviteeEmail } from '../../shared/invitee-email';
import { reminderOffsets } from '../../shared/reminder-offsets';
import type { SourceData } from './source';

type Booking=SourceData['scheduled_events'][number];
/** One old event type under Dial's rules. `missing` says why nobody could book it here. */
export type EventRules={title:string;missing?:string;hoursKnown:boolean;starting:boolean;durations:{durationMinutes:number;durationOptionsMinutes?:number[]};input:Omit<SlotEngineInput,'fromHostDate'|'days'|'internalClaims'>};
export type Better='old'|'same'|null;
type Reason=SlotExclusion|'event_type'|'length'|'email'|'stopped';
type Mail={what:'Confirmation'|'Change of time'|'Reminder'|'Cancellation';at:string};
export type ComparedCase={at:string;title:string;old:string;new:string;better:Better;note?:string;mail:Mail[]};
type Judged=ComparedCase&{raw:Booking;start:string;end:string;occupiedStart:string;occupiedEnd:string;stands:boolean;verdict:'offered'|'refused'|'unknown';/** Refused to a client, though the business could have entered it. */byHand:boolean;/** Cancelled at a time the record does not give. */endUnknown:boolean;reasons:Reason[];clash:boolean;noShow:boolean|null};
export type History={data:SourceData;/** Bookings the source marks as pending, team or otherwise not one confirmed visit. */unjudged:Set<string>;/** When each booking was read from the source. */seenAt:Map<string,string>;capturedAt:string|null;erased:number;saved:boolean};
export type Period={from:string;to:string;fromDate:string;throughDate:string};

const instant=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
const field=(row:object|undefined,key:string)=>(row as Record<string,unknown>|undefined)?.[key];
const meets=(aStart:string,aEnd:string,bStart:string,bEnd:string)=>aStart<bEnd&&aEnd>bStart;
const count=(n:number,one:string,many=`${one}s`)=>`${n} ${n===1?one:many}`;
const minutesBetween=(from:string,to:string)=>Math.round((Date.parse(to)-Date.parse(from))/60000);
function span(minutes:number){const whole=(unit:number)=>minutes>=unit&&minutes%unit===0;return whole(1440)?count(minutes/1440,'day'):whole(60)?count(minutes/60,'hour'):count(minutes,'minute');}

/** Each refused booking counts once, under the first of these that applies. */
const groups:Array<[string,Reason[]]>=[
 ['on a kind of event type a move does not bring',['event_type']],['of a length Dial does not offer',['length']],['for a client without an email address',['email']],['for a client Dial may not write to',['stopped']],['outside the hours',['schedule','date_override']],
 ['at too short notice',['minimum_notice']],['too far ahead',['horizon']],['over the daily limit',['host_day_limit']],['at the time of another visit',['dial_booking','buffer']],['off the start step',['start_increment']],
];
const groupOf=(item:{reasons:Reason[]})=>groups.findIndex(([,reasons])=>reasons.some(reason=>item.reasons.includes(reason)));

/** Run an old scheduler's own bookings, in the order they were made, through the rules that decide a booking in Dial.
 * Pure: it is given everything it reads, and holds nothing. */
export function compareHistory(history:History,rules:Map<string,EventRules>,zone:string,period:Period,extra:{/** The added person whose bookings these are, null for the first person. */who:string|null;/** Addresses Dial books nobody under. */stopped:Set<string>;ownBookings:number;/** Old bookings of everybody else. */others:number;otherLimits:boolean;url:string;ranAt:string}){
 const {data}=history,day=(value:string)=>new Intl.DateTimeFormat('en-US',{timeZone:zone,dateStyle:'medium'}).format(new Date(value));
 const inviteesOf=new Map<string,SourceData['invitees']>();
 for(const invitee of data.invitees)inviteesOf.set(invitee.event,[...inviteesOf.get(invitee.event)??[],invitee]);
 const eventOfInvitee=new Map(data.invitees.map(invitee=>[invitee.uri,invitee.event]));
 // The same visit moved: the old service cancels one record and makes another, which point at each other.
 const movedFrom=new Map<string,string>();
 for(const invitee of data.invitees){
  const before=eventOfInvitee.get(String(field(invitee,'old_invitee'))),after=eventOfInvitee.get(String(field(invitee,'new_invitee')));
  if(before)movedFrom.set(invitee.event,before);if(after)movedFrom.set(after,invitee.event);
 }
 const moved=new Set(movedFrom.values()),saysMoved=data.invitees.some(invitee=>field(invitee,'old_invitee')!==undefined);
 const cancelled=(raw:Booking)=>{const people=inviteesOf.get(raw.uri)??[];return raw.status!=='active'||people.length>0&&people.every(person=>person.status!=='active');};
 const releasedAt=(raw:Booking)=>instant(field(field(raw,'cancellation') as object|undefined,'created_at'))??(inviteesOf.get(raw.uri)??[]).map(person=>instant(field(field(person,'cancellation') as object|undefined,'created_at'))).find(Boolean)??null;

 const readable=data.scheduled_events.flatMap(raw=>{const start=instant(raw.start_time),end=instant(raw.end_time);return start&&end&&end>start?[{raw,start,end}]:[];});
 const standing=readable.filter(({raw})=>!cancelled(raw)&&!history.unjudged.has(raw.uri));
 const made=(item:{raw:Booking;start:string})=>instant(item.raw.created_at)??item.start;
 const held:Array<{uri:string;madeAt:string;stands:boolean;releasedAt:string|null;certain:boolean;claim:InternalClaim}>=[];
 const judge=({raw,start,end}:typeof readable[number]):Judged=>{
  const rule=rules.get(raw.event_type),createdAt=instant(raw.created_at),people=inviteesOf.get(raw.uri)??[],stands=!cancelled(raw),released=releasedAt(raw);
  const member=raw.event_memberships.find(item=>data.user.some(account=>account.uri===item.user)),minutes=minutesBetween(start,end);
  const occupiedStart=instant(member?.buffered_start_time)??start,occupiedEnd=instant(member?.buffered_end_time)??end;
  const clash=stands&&standing.some(other=>other.raw.uri!==raw.uri&&meets(start,end,other.start,other.end));
  // Only a record that carries the mark can say nobody missed the visit, and only once its day had passed.
  const marks=people.map(person=>field(person,'no_show')!==undefined?Boolean(field(person,'no_show')):field(person,'absent')!==undefined?field(person,'absent')===true:null);
  const seen=history.seenAt.get(raw.uri),noShow=!stands||!marks.length||marks.includes(null)||!seen||seen<end?null:marks.includes(true);
  const reasons:Reason[]=[],doubts:string[]=[],notes:string[]=[];
  let byHand=false;
  const own={constraints:rule?.input.constraints,starting:rule?.starting};
  if(history.unjudged.has(raw.uri))doubts.push('The old record is not one confirmed visit with this host.');
  else if(!rule||rule.missing){reasons.push('event_type');notes.push(rule?.missing??'Its event type is not in the files.');}
  else{
   if(resolveEventDuration(rule.durations,minutes)===undefined)reasons.push('length');
   const unreachable=people.some(person=>!isInviteeEmail(person.email.trim()));
   if(unreachable)notes.push('The old record has no email address for this client. Dial’s booking page asks for one. The desk or an agent books such a client without, and then has to tell them themselves: Dial writes them nothing.');
   if(people.some(person=>extra.stopped.has(person.email))){reasons.push('stopped');notes.push('Dial neither books this client nor writes to them, because their address is blocked in Dial today.');}
   const madeAt=createdAt??start,at=new Date(start),parts=zonedParts(at,zone),input=rule.input,from=movedFrom.get(raw.uri);
   const claims=held.filter(item=>item.uri!==from&&item.madeAt<=madeAt&&(item.stands||item.releasedAt!==null&&item.releasedAt>madeAt));
   const refusals=(limits:object)=>[...reasons,...evaluateSlot({...input,internalClaims:claims.map(item=>item.claim),constraints:{...input.constraints,durationMinutes:minutes,...limits}},hostDateForInstant(start,zone),parts.hour*60+parts.minute,at,new Date(end),new Date(madeAt)).exclusions];
   // What the business enters itself, a walk-in among it, needs neither the notice nor the booking window.
   const entered=refusals({enforceMinimumNotice:false,enforceHorizon:false});
   reasons.splice(0,reasons.length,...(unreachable?['email' as const]:[]),...(createdAt?refusals({}):entered));byHand=reasons.length>0&&!entered.length;
   if(entered.length&&entered.every(reason=>reason==='date_override')){reasons.length=0;doubts.push('That day is closed or has hours of its own, and nothing here says since when. A visit booked before you close a day stays in Dial; one tried afterwards is refused.');}
   const {beforeBufferMinutes:before,afterBufferMinutes:after}=input.constraints,occupied=(value:string,shift:number)=>new Date(Date.parse(value)+shift*60000).toISOString();
   const placed={startAt:occupied(start,-before),endAt:occupied(end,after)},blockers=claims.filter(({claim})=>meets(placed.startAt,placed.endAt,claim.startAt,claim.endAt));
   if(blockers.length&&blockers.every(item=>!item.certain)&&reasons.every(reason=>reason==='dial_booking'||reason==='buffer')){reasons.length=0;doubts.push('It meets another visit that cannot be judged.');}
   if(!rule.hoursKnown)doubts.push('The hours of this event type are not known.');
   if(!createdAt)doubts.push('The old record does not say when it was booked.');
   if(!reasons.length||byHand)held.push({uri:raw.uri,madeAt,stands,releasedAt:released,certain:!doubts.length&&!byHand,claim:{eventTypeId:input.constraints.eventTypeId,hostDate:hostDateForInstant(start,zone),...placed,bookingStartAt:start,bookingEndAt:end}});
   const setting=own.starting?'Dial’s starting setting, because the files do not hold the old one':'the setting in Dial now';
   if(reasons.includes('minimum_notice'))notes.push(madeAt<start?`Booked ${span(minutesBetween(madeAt,start))} ahead; Dial asks clients for ${span(input.constraints.minimumNoticeMinutes)} (${setting}).`:`Written down after it began, as for a walk-in.${byHand?' Dial can write down such a visit too.':''}`);
   if(reasons.includes('horizon')&&madeAt<start)notes.push(`Booked ${span(Math.floor(minutesBetween(madeAt,start)/1440)*1440)} ahead, beyond how far Dial opens its calendar to clients (${setting}).`);
   if(byHand&&madeAt<start)notes.push('The old record does not say whether the client or the business booked it.');
   if(reasons.includes('start_increment'))notes.push(`Dial offers a start every ${input.constraints.slotIncrementMinutes} minutes (${setting}).`);
   if(reasons.includes('length'))notes.push(`It lasted ${span(minutes)}.`);
  }
  const verdict=reasons.length?'refused' as const:doubts.length?'unknown' as const:'offered' as const;
  const onlyClash=reasons.length>0&&reasons.every(reason=>reason==='dial_booking'||reason==='buffer');
  if(clash&&onlyClash)notes.push('The old record does not say whether the two visits belonged together. Dial’s booking page takes only one of them. You could put the second beside the first yourself, on purpose, and Dial would show both.');
  const label=(reason:Reason)=>reason==='event_type'?'this event type does not come across':reason==='length'?'the event type has no such length':reason==='email'?'the client has no email address':reason==='stopped'?'Dial may not write to this client':reason==='dial_booking'?'another visit is booked then':exclusionLabel(reason);
  const mail:Mail[]=[],endUnknown=verdict==='offered'&&!stands&&!released&&!moved.has(raw.uri);
  if(endUnknown)notes.push('The old record does not say when it was cancelled, so which mail came after the confirmation is not known.');
  if(verdict==='offered'){
   const madeAt=createdAt!;mail.push({what:movedFrom.has(raw.uri)?'Change of time':'Confirmation',at:madeAt});
   for(const offset of reminderOffsets){const at=new Date(Date.parse(start)-offset*60000).toISOString();if(at>madeAt&&(stands||released!==null&&released>at))mail.push({what:'Reminder',at});}
   if(!stands&&released&&!moved.has(raw.uri))mail.push({what:'Cancellation',at:released});
  }
  return {raw,start,end,occupiedStart,occupiedEnd,stands,verdict,byHand,endUnknown,reasons,clash,noShow,at:start,title:rule?.title??'Booking',
   old:!stands?`Booked, then ${moved.has(raw.uri)?'moved to another time':'cancelled'}`:noShow?'Booked, and marked as a no-show':clash?'Booked at the same time as another visit':'Booked, and it stands in the old record',
   new:verdict==='offered'?'Offered at the same time':verdict==='unknown'?'Not known':`Refused${byHand?' on the booking page':''}: ${[...new Set(reasons)].map(label).join('; ')}${byHand?'. You could still have entered it yourself':''}`,
   better:verdict==='refused'?!stands||noShow||byHand||clash&&onlyClash?null:'old':verdict==='offered'&&stands&&!clash?'same':null,
   ...(notes.length||doubts.length?{note:[...notes,...doubts].join(' ')}:{}),mail};
 };
 const inPeriod=(item:{start:string})=>item.start>=period.from&&item.start<period.to;
 // Visits just outside the period still hold time inside it, so they are judged and then left out of the counts.
 const around=(item:{start:string})=>item.start>=new Date(Date.parse(period.from)-2*86400000).toISOString()&&item.start<new Date(Date.parse(period.to)+2*86400000).toISOString();
 const all=readable.filter(around).sort((a,b)=>made(a).localeCompare(made(b))||a.start.localeCompare(b.start)||a.raw.uri.localeCompare(b.raw.uri)).map(judge);
 const cases=all.filter(inPeriod).sort((a,b)=>a.start.localeCompare(b.start));
 const visits=cases.filter(item=>item.stands&&!history.unjudged.has(item.raw.uri));

 // Time the old service kept for a visit Dial would not hold, or kept free around one. Would Dial still have offered it at the end?
 const slots=new Map<string,AvailableSlot[]>(),heldNow=held.filter(item=>item.stands).map(item=>item.claim);
 const openOn=(id:string,rule:EventRules,date:string)=>{
  const key=`${id} ${date}`;let list=slots.get(key);
  if(!list){list=listAvailableSlots({...rule.input,constraints:{...rule.input.constraints,enforceMinimumNotice:false,enforceHorizon:false},internalClaims:heldNow,fromHostDate:date,days:1});slots.set(key,list);}
  return list;
 };
 const bookable=[...rules].filter(([,rule])=>!rule.missing&&rule.hoursKnown);
 const open:ComparedCase[]=[];let oldBooked=0;
 for(const item of visits){
  const elsewhere=item.reasons.includes('event_type'),margins=item.verdict==='offered'&&(item.occupiedStart<item.start||item.occupiedEnd>item.end);
  if(!elsewhere&&!margins)continue;
  if(standing.some(other=>other.raw.uri!==item.raw.uri&&meets(item.occupiedStart,item.occupiedEnd,other.start,other.end)))oldBooked++;
  const date=hostDateForInstant(item.start,zone);
  for(const [id,rule] of [...bookable].sort(([a],[b])=>Number(b===item.raw.event_type)-Number(a===item.raw.event_type))){
   const slot=openOn(id,rule,date).find(offer=>meets(offer.startAt,offer.endAt,item.occupiedStart,item.occupiedEnd)&&!standing.some(other=>other.raw.uri!==item.raw.uri&&meets(offer.startAt,offer.endAt,other.start,other.end)));
   if(!slot)continue;
   const before=minutesBetween(item.occupiedStart,item.start),after=minutesBetween(item.end,item.occupiedEnd);
   open.push({at:slot.startAt,title:rule.title,mail:[],better:'old',new:'Left open for booking',
    old:elsewhere?`Kept for a visit of “${item.title}”`:`Kept free: ${[before?`${span(before)} before`:'',after?`${span(after)} after`:''].filter(Boolean).join(' and ')} a visit of “${item.title}”`,
    note:elsewhere?'Dial does not hold visits of that event type. Close those times in Dial, or they can be booked twice.':'Set that time before or after on the event type in Dial before publishing.'});
   break;
  }
 }

 const offered=cases.filter(item=>item.verdict==='offered'),refused=cases.filter(item=>item.verdict==='refused'),unknown=cases.filter(item=>item.verdict==='unknown'),lost=refused.filter(item=>item.better==='old'),stood=refused.filter(item=>item.stands).length,byHand=refused.filter(item=>item.byHand);
 const pairs=(list:Judged[])=>list.reduce((n,item,index)=>n+list.slice(index+1).filter(other=>meets(item.start,item.end,other.start,other.end)).length,0);
 const met=pairs(visits),metHere=pairs(visits.filter(item=>item.verdict==='offered'));
 const mails=offered.flatMap(item=>item.mail),mailed=(...what:Mail['what'][])=>mails.filter(item=>what.includes(item.what)).length;
 const endless=offered.filter(item=>item.endUnknown).length,reminders=reminderOffsets.map(span).join(' and ');
 const marked=visits.filter(item=>item.noShow!==null),noShows=marked.filter(item=>item.noShow).length,ended=cases.filter(item=>!item.stands),shifted=ended.filter(item=>moved.has(item.raw.uri)).length;
 const starting=[...rules.values()].some(rule=>rule.starting&&!rule.missing);
 const why=groups.flatMap(([name],index)=>{const n=refused.filter(item=>groupOf(item)===index).length;return n?[`${n} ${name}`]:[];});
 const measures:Array<{label:string;old:string|null;new:string|null;better:Better}>=!cases.length?[]:[
  {label:'Bookings looked at',old:String(cases.length),new:null,better:null},
  {label:'Offered at the same time',old:String(cases.length),new:`${offered.length}${unknown.length?`, and ${unknown.length} not known`:''}`,better:lost.length?'old':unknown.length||refused.length?null:'same'},
  {label:'Refused, and why',old:null,new:`${refused.length}${why.length?`: ${why.join(', ')}`:''}.${byHand.length?` You could still have entered ${byHand.length} of them yourself.`:''} Busy in another calendar: not known`,better:lost.length?'old':null},
  {label:'Times two visits met',old:String(met),new:String(metHere),better:!unknown.length&&met===metHere?'same':null},
  {label:'Times open to clients while the business was taken',old:`${oldBooked} booked over`,new:bookable.length?`${open.length} left open; whether anybody would have booked them is not known`:null,better:!bookable.length?null:open.length?'old':oldBooked?null:'same'},
  {label:'Mail to clients',old:null,new:`${count(mailed('Confirmation'),'confirmation')} when booked, ${count(mailed('Reminder'),'reminder')} (${reminders} before), ${count(mailed('Change of time','Cancellation'),'notice')} of a change or cancellation, for the ${count(offered.length,'booking')} offered${endless?`. ${count(endless,'cancelled booking')} without a cancellation time: later mail not known`:''}${saysMoved?'':'. Which visits were moved is not known from these files, so mail about that is not counted'}`,better:null},
  {label:'No-shows recorded',old:marked.length?`${noShows}${marked.length<visits.length?` among the ${marked.length} of ${visits.length} visits whose record says`:''}`:null,new:null,better:null},
  {label:'Cancellations recorded',old:`${ended.length}${shifted?`, ${shifted} of them moved to another time`:''}`,new:null,better:null},
 ];

 // The worst first, with each kind of trouble represented before any is repeated.
 const spread=(list:Judged[])=>{const first=new Set<number>(),head:Judged[]=[],tail:Judged[]=[];for(const item of list){const group=groupOf(item);(first.has(group)?tail:head).push(item);first.add(group);}return [...head,...tail];};
 const tiers:ComparedCase[][]=[spread(lost),open,spread(byHand),refused.filter(item=>item.clash&&item.better===null&&!item.byHand),spread(refused.filter(item=>!item.clash&&item.better===null&&!item.byHand)),unknown];
 const kept=[4,4,1,1,1,1],examples=new Set<ComparedCase>(tiers.flatMap((tier,index)=>tier.slice(0,kept[index])));
 for(const item of tiers.flat())if(examples.size<12)examples.add(item);
 const more=tiers.flat().length-examples.size;
 if(!examples.size)for(const item of offered.slice(0,3))examples.add(item);
 const shown=({at,title,old,new:here,better,note}:ComparedCase)=>({at,title,old,new:here,better,...(note?{note}:{})});

 const starts=readable.map(item=>item.start).sort(),unreadable=data.scheduled_events.length-readable.length,early=visits.filter(item=>(history.seenAt.get(item.raw.uri)??item.end)<item.end).length;
 const range=`${day(period.from)} and ${day(new Date(Date.parse(period.to)-1).toISOString())}`,run=starts.length?`from ${day(starts[0])} to ${day(starts.at(-1)!)}`:null;
 const late=history.capturedAt!==null&&history.capturedAt<period.to,gap=!starts.length||starts[0].slice(0,10)>period.from.slice(0,10);
 const hoursMissing=new Set(cases.filter(item=>{const rule=rules.get(item.raw.event_type);return rule&&!rule.missing&&!rule.hoursKnown;}).map(item=>item.raw.event_type)).size;
 const left=[unreadable?`${count(unreadable,'old record')} without a usable time`:'',history.erased?`${count(history.erased,'erased record')}`:'',hoursMissing?`the hours of ${count(hoursMissing,'event type')}, so what would have been refused for hours there`:'',extra.ownBookings?`${count(extra.ownBookings,'booking')} Dial took itself in this period`:'',extra.others?`${count(extra.others,'old booking')} of other people here, who are compared one at a time`:'',extra.otherLimits?'the weekly, monthly, minute and per-client limits set in Dial':''].filter(Boolean);
 const notCompared=[
  `${more?`The examples are not all: ${count(more,'more case')} refused, left open or not known ${more===1?'is':'are'} on the page. `:''}The records hold bookings ${run??'for no date'}${history.capturedAt?`, as the old service gave them on ${day(history.capturedAt)}`:''}.${gap?' An earlier day without bookings may only be missing from them.':''}${late?' Anything booked, cancelled or missed after that day is not in them.':''}${early?` ${count(early,'visit was','visits were')} saved before the day came, so how they ended is not known.`:''}${history.saved?'':' These files are not saved in Dial: choose them again on the page to see every case.'}`,
  ...(left.length?[`Left out: ${left.join('; ')}.`]:[]),
  'Appointments in other calendars and time blocked by hand are not in the records, so what a busy calendar would have refused, and what Dial would have offered over it, is not known.',
  `${starting?'The files do not hold the old notice, booking window, daily limit or start step. Where you have not set them in Dial, its starting settings were used, so those refusals change when you set them. ':'The files do not hold the old notice, booking window, daily limit or start step, so refusals follow what is set in Dial today. '}Hours are the old ones as last saved, or yours in Dial, read in ${zone}; earlier hours are not in the records.`,
  'What the old service mailed, and when, is not in the records. A visit without a no-show mark is not proof that the client came. Not looked at: prices, deposits, packages, receipts, text messages, and clients who asked for no reminders. Dial sends no texts. Reminders can be turned off for one client, who keeps their other mail: set that in Dial for each client who asked, because the files do not say.',
  'Clients who found no time and left are in no record, and a client Dial refused might have taken another time.',
 ];
 const forWhom=extra.who?` for ${extra.who}`:'';
 const headline=!cases.length
  ?`The old service’s records hold no bookings${forWhom} between ${range}, so there is nothing to compare: that can be a quiet period or missing records${run?`, which run ${run}`:''}.`
  :`On ${starting?'its starting settings where you set none':'its settings today'}, Dial would have offered ${offered.length} of the ${count(cases.length,'booking')} the old service took${forWhom} between ${range} at the same time and refused ${refused.length}${stood?` (${count(stood,'visit')} that stood in the old record)`:''}${byHand.length?`, ${byHand.length} of them only on its booking page: you could have entered ${byHand.length===1?'that one':'those'} yourself`:''}${unknown.length?`, with ${unknown.length} not known`:''}${open.length?`; it would also have left ${count(open.length,'time')} open that the old service kept`:''}${met?`; the old service let two visits meet ${count(met,'time')}, Dial ${metHere}`:''}.`;
 return {
  hostZone:zone,
  answer:{basis:'replay' as const,period:{from:period.from,to:period.to},ran_at:extra.ranAt,cases:cases.length,headline,measures,examples:[...examples].map(shown),not_compared:notCompared,url:extra.url},
  all:[...cases.map(item=>({...shown(item),mail:item.mail})),...open.map(item=>({...shown(item),mail:item.mail}))].sort((a,b)=>a.at.localeCompare(b.at)),
 };
}
export type Comparison=ReturnType<typeof compareHistory>;

/** No old records at all: say so in the same shape, never "fine". */
export function nothingToCompare(period:Period,zone:string,url:string,ranAt:string):Comparison{
 return {hostZone:zone,all:[],answer:{basis:'replay',period:{from:period.from,to:period.to},ran_at:ranAt,cases:0,headline:'Dial holds no records from an old scheduler, so it cannot say what would have happened.',measures:[],examples:[],url,not_compared:[
  'Nothing was compared. Capture the old service’s bookings for this period and pass the files here, or choose them on the page.',
  'For Calendly, the download command needs --since with the first day to compare; without it a capture holds only bookings still to come. Cal.com and SavvyCal captures hold past bookings.',
 ]}};
}
