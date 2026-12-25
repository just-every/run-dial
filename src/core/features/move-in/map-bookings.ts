import type { SourceData } from './source';
import { REMOVED_CREDENTIAL } from '../../../../modules/import-kit/src/provenance/credentials.ts';
import { isInviteeEmail } from '../../shared/invitee-email';
import { stableId, safeText, canonicalZone, hostDate, type NativeValue, type Snapshot, type Accounting } from './model';
import type { Owner } from './owners';
import { deskPhone } from '../bookings';
import { noAddress } from '../../shared/no-address';
import { onOneLine } from '../../shared/one-line';
import { normalizePhoneNumber, phoneReading } from '../../shared/phone';
import { sourceClient, sourcePhone } from './source-client';
const country=(profile:Snapshot['profile'])=>typeof profile?.country==='string'?profile.country:null;
export function mapBooking(raw:SourceData['scheduled_events'][number],data:SourceData,events:Map<string,NativeValue>,snapshot:Snapshot,zone:string,asOf:string,tokenHash:string,operatorId:string,{person,left}:Owner={person:null}){
 const id=stableId(raw.uri),invitees=data.invitees.filter(i=>i.event===raw.uri&&i.status==='active'),invitee=invitees[0];
 const accounting:Accounting={kind:'bookings',sourceId:raw.uri,name:invitee?.name??raw.name??'Booking',...(Number.isFinite(Date.parse(raw.start_time))?{startAt:raw.start_time}:{}),outcome:'imported',bookingOutcome:'toImport',reason:'Confirmed; imported silently.'};
 function skip(reason:string,reject=false,bookingOutcome:Accounting['bookingOutcome']='invalid'){return {id,value:undefined,accounting:{...accounting,outcome:reject?'rejected' as const:'skipped' as const,reason,bookingOutcome}};}
 if(raw.status!=='active')return skip('Cancelled in source.',false,'cancelled');
 if(!Number.isFinite(Date.parse(raw.start_time))||!Number.isFinite(Date.parse(raw.end_time)))return skip('Invalid booking instant.',true);
 if(Date.parse(raw.start_time)<=Date.parse(asOf))return skip('Already past at import time.',false,'past');
 if(invitees.length!==1||raw.invitees_counter.active!==1)return skip('Several invitees or missing invitee. Dial does not hold this time: close it in Dial before publishing.',false,'severalInvitees');
 if(left)return skip('The person this event type belongs to in Dial takes no bookings any more. Dial does not hold this time: bring them back or give the client to someone else.',true);
 // Somebody is booked whether or not their event type came along, so the time is held either way.
 const event=events.get(raw.event_type)?.tables.event_types[0],notes:string[]=[];
 if(!event)notes.push('Its event type is not in Dial, so Dial holds the time and the person without one.');
 if(raw.event_guests.length)notes.push(`${raw.event_guests.length} added guest${raw.event_guests.length===1?'':'s'} stayed with the source; Dial does not write to them.`);
 const hosts=raw.event_memberships.some(m=>m.user===data.user[0].uri)?raw.event_memberships.filter(m=>m.user!==data.user[0].uri).map(m=>typeof m.user_name==='string'?m.user_name:'another host'):[];
 if(hosts.length)notes.push(`The source has it with ${hosts.join(' and ')} too. Dial holds it once, on this calendar: close the time for ${hosts.length>1?'them':hosts[0]} too.`);
 // A catch-up can find an event the owner has since opened for requests only; nobody agreed this time with them, so it is not brought in.
 const email=sourceClient(invitee,raw),unreachable=noAddress(email),phone=unreachable||typeof invitee.phone==='string'?sourcePhone(invitee,raw):'';
 if(unreachable)notes.push(`The source has no email address for this person, so Dial tells them nothing${phone?'':', and it has no telephone number either'}: somebody has to tell them of any change.`);
 if(event?.request_only===1)return skip('This event type is open for requests only in Dial, so Dial brings no bookings in on it. Make it bookable and catch up again, or create this booking by hand.',true,'skippedEvent');
 try{
 const start=new Date(raw.start_time).toISOString(),end=new Date(raw.end_time).toISOString(),duration=(Date.parse(end)-Date.parse(start))/60000;
 if(!Number.isInteger(duration)||duration<5||duration>480)throw new Error('Booking duration must be 5–480 minutes.');
 safeText(invitee.name,160,'Invitee name');safeText(email,320,'Invitee email');if(!unreachable&&!isInviteeEmail(invitee.email))throw new Error('Invalid invitee email.');
 const inviteeZone=canonicalZone(invitee.timezone)??zone;
 if(!canonicalZone(invitee.timezone))notes.push(`The source has no usable time zone for this person; the host's is shown.`);
 const member=raw.event_memberships.find(m=>m.user===data.user[0].uri);
 const before=typeof member?.buffered_start_time==='string'?new Date(member.buffered_start_time).toISOString():start;
 const after=typeof member?.buffered_end_time==='string'?new Date(member.buffered_end_time).toISOString():end;
 if(before>start||after<end)throw new Error('Invalid source occupied interval.');
 // Only the appointments themselves can clash. Clear-up time that runs into a neighbour is the source's own arrangement.
 const others=snapshot.busy.filter(b=>b.id!==id&&(b.person??null)===(person?.id??null));
 if(others.some(b=>!b.hold&&b.start<end&&b.end>start))return skip('Overlapping confirmed Dial or earlier imported booking. If both visits stand, the desk or an agent can book this one beside the other on purpose.',true,'overlapping');
 // A hold keeps the whole interval, as it does against every other booking. It can lapse, so the caller keeps this record open.
 const hold=others.find(b=>b.hold&&b.occupiedStart<after&&b.occupiedEnd>before)?.hold;
 const holding={paying:'A customer is paying for this time in Dial',offered:'This time is offered to someone on a private link in Dial',requested:"Someone's request for this time is waiting for an answer in Dial"};
 if(hold)return {...skip(`${holding[hold]}, so Dial does not hold it. If they book it, agree another time with one of the two people. If the hold ends unused, capture the old scheduler again and apply that catch-up.`,true,'overlapping'),held:true};
 if(others.some(b=>b.occupiedStart<after&&b.occupiedEnd>before))notes.push('Its time before or after runs into a neighbouring booking, as it does in the source.');
 const loc=raw.location;const location=typeof loc.join_url==='string'?loc.join_url:typeof loc.location==='string'?loc.location:typeof loc.phone_number==='string'?loc.phone_number:'';
 safeText(location,2000,'Booking location');if(location.startsWith('http')&&!/^https:\/\/[^\s]+$/u.test(location))throw new Error('Source join link must use HTTPS.');
 if(!location)notes.push('The source has no place or link for it; find that before the day.');
 const passcode=(loc.data as {password?:unknown}|null|undefined)?.password===REMOVED_CREDENTIAL;
 if(passcode)notes.push('Its meeting has a passcode, which Dial does not save: the link asks for it. The person has it in the confirmation from the source.');
 const payment=invitee.payment as {successful?:unknown;amount?:unknown;currency?:unknown;provider?:unknown;external_id?:unknown}|null|undefined;
 const paid=payment?.successful===true?`${payment.amount} ${payment.currency} through ${payment.provider}, reference ${payment.external_id}`:'';
 if(paid)notes.push(`Already paid in the source: ${paid}. Dial did not take this money: a refund is made there, not in Dial.`);
 const locationType=!location?'custom':loc.type==='physical'?'in_person':loc.type==='inbound_call'?'phone':loc.type==='google_conference'?'google_meet':/^https:\/\//u.test(location)?'fixed_link':'custom';
 const locationLabel=locationType==='in_person'?'In person':locationType==='phone'?'Call the host':locationType==='google_meet'?'Google Meet':locationType==='fixed_link'?(passcode?'Meeting link (the passcode is in your first confirmation)':'Existing meeting link'):!location?'Not in the saved data':loc.type==='outbound_call'?'The host calls this number':'As agreed in the source';
 const occurrence=stableId(`${raw.uri}:occurrence`),created=new Date(raw.created_at).toISOString();
 const tables:NativeValue['tables']={bookings:[{id,event_type_id:event?.id??null,event_slug:event?.slug??'moved-in',event_title:safeText(raw.name??event?.title??'Booking',120,'Booking title'),duration_minutes:duration,location_type:locationType,location_label:locationLabel,location_value:location,invitee_name:onOneLine(invitee.name),invitee_email:unreachable?email:invitee.email,host_timezone:zone,invitee_timezone:inviteeZone,state:'confirmed',ical_uid:`dial-${id}@dial`,calendar_state:'succeeded',meeting_state:'not_required',meeting_url:typeof loc.join_url==='string'?loc.join_url:null,current_occurrence_id:occurrence,created_at:created,updated_at:asOf,cancelled_at:null,cancelled_reason:null,calendar_provider_event_id:null,calendar_provider_updated_at:null,imported:1}],booking_occurrences:[{id:occurrence,booking_id:id,sequence:0,start_at:start,end_at:end,occupied_start_at:before,occupied_end_at:after,host_date:hostDate(start,zone),state:'current',is_current:1,replaced_by_occurrence_id:null,created_at:created,closed_at:null}],booking_answers:[],booking_manage_tokens:[{id:stableId(`${raw.uri}:manage`),booking_id:id,token_hash:tokenHash,expires_at:new Date(Date.parse(start)+90*86400000).toISOString(),rotated_at:null,invalidated_at:null,created_at:asOf,updated_at:asOf}],booking_history:[],booking_attendance:[],booking_calendar_conflicts:[],...(person?{booking_people:[{booking_id:id,host_id:person.id}]}:{})};
 for(const [i,a]of invitee.questions_and_answers.entries()){safeText(a.question,240,'Answer label');safeText(a.answer,4000,'Answer');tables.booking_answers.push({id:stableId(`${raw.uri}:answer:${i}`),booking_id:id,question_key:`imported_${i}`,question_label:a.question,question_kind:'textarea',value_json:JSON.stringify(a.answer),created_at:created});}
 if(phone)tables.booking_answers.push({id:stableId(`${raw.uri}:phone`),booking_id:id,question_key:deskPhone.key,question_label:deskPhone.label,question_kind:deskPhone.kind,value_json:JSON.stringify(safeText(normalizePhoneNumber(phone,phoneReading({country:country(snapshot.profile),timezone:zone}))??phone,40,'Telephone number')),created_at:created});
 if(paid)tables.booking_answers.push({id:stableId(`${raw.uri}:payment`),booking_id:id,question_key:'imported_payment',question_label:'Paid before the move',question_kind:'textarea',value_json:JSON.stringify(safeText(paid,4000,'Payment')),created_at:created});
 // The reviewed snapshot time is immutable across apply/resume. It is not the
 // server's apply wall-clock time; the original provider creation stays above.
 tables.booking_history.push({id:stableId(`${raw.uri}:created`),booking_id:id,occurrence_id:occurrence,action:'created',actor_type:'operator',actor_id:operatorId,previous_start_at:null,new_start_at:start,reason:'Imported from saved source at the reviewed snapshot as-of time; application wall-clock time is not recorded.',created_at:asOf});
 snapshot.busy.push({id,start,end,occupiedStart:before,occupiedEnd:after,person:person?.id??null});
 return {id,accounting:notes.length?{...accounting,outcome:'changed' as const,reason:`Confirmed; imported silently. ${notes.join(' ')}`}:accounting,value:{tables} as NativeValue};
 }catch(error){return skip(error instanceof Error?error.message:'Invalid booking.',true);}
}
