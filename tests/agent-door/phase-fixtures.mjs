import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {profile,eventInput} from './native-owner.mjs';
import {connectCalendar} from './native-calendar.mjs';
import {movedInByOwner} from './move-in-fixture.mjs';

let round=0;
export default async function prepare(context) {
 const {request,origin,cookie,database}=context;
 const index=round++;
 const headers={Origin:origin,Cookie:cookie,'Content-Type':'application/json','CF-Connecting-IP':`192.0.2.${index+1}`};
 const clientTarget=`synthetic-dial-${index*4+1}@example.invalid`,clientSource=`synthetic-dial-${index*4+2}@example.invalid`;
 const data=async(path,body,method=body===undefined?'GET':'POST')=>{const response=await request(new URL(path,origin).href,{method,redirect:'manual',headers,...(body===undefined?{}:{body:JSON.stringify(body)})});assert.ok(response.ok,`Native phase fixture ${method} ${path.split('?')[0]} HTTP ${response.status}`);return response.status===204?null:response.json();};
 await data('/api/app/profile',profile,'PATCH');
 await connectCalendar({...context,data});
 for (const existing of await data('/api/app/event-types')) if(existing.status==='published') await data(`/api/app/event-types/${existing.id}/disable`,{});
 const event=await data('/api/app/event-types',eventInput('synthetic-dial-'+randomUUID()));
 await data(`/api/app/event-types/${event.id}/publish`,{});
 // A person creates native fixture work; no agent admission or delayed agent effect is invented.
 const date=new Date(Date.now()+(3+index)*86400000);date.setUTCHours(12,0,0,0);
 const selection={startAt:date.toISOString(),inviteeTimezone:'UTC'};
 const selected=await data(`/api/public/book/${profile.handle}/${event.slug}/selection`,selection);
 const confirmPath=`/api/public/book/${profile.handle}/${event.slug}/confirm`;
 const targetBooking=await data(confirmPath,{...selection,nonce:selected.nonce,name:'Jordan Rivera',email:clientTarget,answers:{}});
 const later=new Date(date.getTime()+3600000).toISOString();
 const selected2=await data(`/api/public/book/${profile.handle}/${event.slug}/selection`,{...selection,startAt:later});
 const sourceBooking=await data(confirmPath,{...selection,startAt:later,nonce:selected2.nonce,name:'Morgan Ellis',email:clientSource,answers:{}});
 const db=await database('DB');
 for(const receipt of [targetBooking,sourceBooking]){
  assert.ok(receipt.bookingReference,'the public confirmation returns a native booking reference');
  const booked=await db.prepare('SELECT state,event_type_id FROM bookings WHERE id=?').bind(receipt.bookingReference).first();
  assert.equal(booked?.state,'confirmed');
  assert.equal(booked.event_type_id,event.id);
  const upsert=await db.prepare("SELECT 1 AS queued FROM delivery_outbox WHERE kind='calendar_upsert' AND booking_id=?").bind(receipt.bookingReference).first();
  assert.ok(upsert?.queued,'the connected booking schedules its native calendar write');
 }
 const link=await data('/api/app/booking-links',{eventTypeId:event.id,kind:'single_use',expiresAt:new Date(Date.now()+86400000).toISOString(),offeredStarts:[new Date(date.getTime()+7200000).toISOString()],holdHours:12});
 const poll=await data('/api/app/polls',{eventTypeId:event.id,title:'Planning alternatives',participants:[{name:'Sam Patel',email:'synthetic-dial-3@example.invalid'}],starts:[new Date(date.getTime()+10800000).toISOString(),new Date(date.getTime()+14400000).toISOString()],closesAt:new Date(Date.now()+86400000).toISOString(),hold:true,showTally:false});
 const requestBody={inviteeName:'Taylor Brooks',inviteeEmail:'synthetic-dial-4@example.invalid',inviteeTimezone:'UTC',note:'Please find another time.',windows:[{date:date.toISOString().slice(0,10),startMinute:1020,endMinute:1080}]};
 const review=await data(`/api/public/events/${profile.handle}/${event.slug}/request/review`,requestBody);
 await data(`/api/public/events/${profile.handle}/${event.slug}/request?nonce=${encodeURIComponent(review.nonce)}`,requestBody);
 // Only age synthetic fixture time. The signed tool must still enforce the end-time gate.
 const ended=await db.prepare("SELECT id,current_occurrence_id AS occurrenceId FROM bookings WHERE id=?").bind(sourceBooking.bookingReference).first();
 const past=new Date(Date.now()-(index+1)*86400000),end=new Date(past.getTime()+1800000).toISOString();
 await db.prepare("UPDATE booking_occurrences SET start_at=?,end_at=?,occupied_start_at=?,occupied_end_at=?,host_date=? WHERE id=?")
  .bind(past.toISOString(),end,past.toISOString(),end,past.toISOString().slice(0,10),ended.occurrenceId).run();
 const slotStart=new Date(date.getTime()+6*3600000).toISOString(),moveStart=new Date(date.getTime()+7*3600000).toISOString();
 const offerStarts=[5,8,9].map(hours=>new Date(date.getTime()+hours*3600000).toISOString());
 const variableStarts=[10,11].map(hours=>new Date(date.getTime()+hours*3600000).toISOString());
 const offerProspect={name:"Synthetic Prospect",email:`prospect-${randomUUID()}@example.invalid`};
 const moveIn=await movedInByOwner(async(path,form)=>{const session={...headers};delete session['Content-Type'];const response=await request(new URL(path,origin).href,{method:'POST',headers:session,...(form?{body:form}:{})});assert.ok(response.ok,`Native move-in fixture HTTP ${response.status}`);return response.json();},index);
 const released=await db.prepare("SELECT booking_id AS id FROM move_in_differences WHERE kind='cancelled' AND decision IS NULL ORDER BY rowid DESC").first();
 // Each phase books somebody else: a second person of one name has to be told apart first.
 const unreachable=await data('/api/app/bookings',{idempotencyKey:randomUUID(),eventTypeId:event.id,startAt:new Date(date.getTime()+1800000).toISOString(),inviteeTimezone:'UTC',name:`Casey Lane ${index+1}`,email:'',answers:{},overrideNoticeAndHorizon:false});
 const clientWithoutAddress={client:unreachable.inviteeEmail,given:`given-${randomUUID()}@example.invalid`};
 return {values:{clientWithoutAddress,moveIn:{...moveIn,cancelled:released.id},offerStarts,variableStarts,offerProspect,ended,slotDay:slotStart.slice(0,10),slotStart,moveStart,nativeEvent:event,link,poll,clientTarget,clientSource,agentSlug:'synthetic-dial-agent-'+randomUUID(),sharedSlugs:[1,2].map(()=>'synthetic-dial-shared-'+randomUUID())}};
}
