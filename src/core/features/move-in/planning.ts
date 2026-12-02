import { reportV2 } from './report-schema';
import { planD1Import, canonicalJson, sha256, type D1ImportContext, type ImportPlan, type TargetEffect } from '../../../../modules/import-kit/src/d1/index.ts';
import { deriveOpaqueToken, hashToken } from '../../platform/auth/tokens';
import { namespace, importLimits, type readSavedFiles } from './source';
import { mapAcuityClient } from './map-acuity-client';
import { readFileSource } from '../../../../modules/import-kit/src/readers/index.ts';
import { stableId, json, validZone, safeText, type Choices, type NativeValue, type Snapshot, type Accounting } from './model';
import { mapEvent } from './map-events';
import { mapBooking } from './map-bookings';
import { identityOf } from './catch-up';
import { sourceDifferences, type ImportedBooking } from './differences';
import { captureFacts, schedulingUrl } from './facts';
import type { Difference } from './difference-report';
/** A catch-up leaves every record it shares with an applied import out of its plan:
 * the import kit keeps one saved copy per source record, so those records are never
 * duplicated, overwritten or saved again, and their erasure never depends on a second copy. */
export type CatchUp={known:Set<string>;imported:ImportedBooking[]};
/** The capture's identity: its file names and digests, as the upload review binds them. */
export const captureIdentity=(artifacts:Array<{name:string;sha256:string;size:number}>)=>sha256(canonicalJson(artifacts.map(a=>({name:a.name,sha256:a.sha256,size:a.size})).sort((a,b)=>a.name.localeCompare(b.name))));
export async function planMoveIn(source:Awaited<ReturnType<typeof readSavedFiles>>,choices:Choices,asOf:string,snapshot:Snapshot,context:D1ImportContext,secret:string,nonces:string[],catchUp?:CatchUp){
 if(!Number.isFinite(Date.parse(asOf)))throw new Error('Invalid as-of instant.');
 const {bundle,data,origins,capturedAt,losses,acuity}=source;const user=data.user[0];
 const zone=acuity?String(snapshot.profile?.timezone??user.timezone):choices.zone??String(snapshot.profile?.timezone??user.timezone);if(!validZone(zone))throw new Error('Choose a valid IANA host timezone.');
 const effects=new Map<string,TargetEffect>();
 const artifact=bundle.artifacts[0],capture=captureIdentity(bundle.artifacts);
 const acuityReview=acuity?sha256(canonicalJson([capture,choices,context.authorization.principalId])):undefined;
 const existingRows:Accounting[]=[];
 const pending:Array<{kind:string;sourceId:string;input:ReturnType<typeof json>}>=[];
 const known=(kind:'profile'|'event'|'booking'|'client',sourceId:string)=>catchUp?.known.has(identityOf(kind,sourceId))??false;
 const alreadyHere={profile:0,eventTypes:0,bookings:0,...(acuity?{clients:0}:{})};
 function record(kind:string,sourceId:string,payload:unknown,accounting:Accounting[],value?:NativeValue,file?:string){
  const related=new Set([sourceId]);
  if(kind==='booking')for(const invitee of data.invitees.filter(i=>i.event===sourceId))related.add(invitee.uri);
  if(kind==='event')for(const association of data.event_availability.filter(a=>a.event_type===sourceId))if(association.availability_rule.uri)related.add(association.availability_rule.uri);
  accounting=[...accounting,...losses.filter(loss=>related.has(loss.sourceId)).map(loss=>({kind:'settings' as const,sourceId,name:loss.field,outcome:'skipped' as const,reason:loss.reason}))];
  const origin=origins.get(`${({profile:'user',event:'event_types',booking:'scheduled_events'} as Record<string,string>)[kind]}:${sourceId}`)??bundle.artifacts.find(item=>item.name===file)??artifact;
  const input=json({raw:payload,accounting});if(value)effects.set(sourceId,{targetKind:kind,targetId:stableId(sourceId),value:json(value)});
  // Only carried Acuity records claim the canonical source ID. A rejected row
  // belongs to its review, so a corrected capture can make a native record.
  const custodyId=acuityReview&&!value&&['booking','event','client'].includes(kind)?`${sourceId}/review/${acuityReview}/${bundle.records.length+pending.length}`:sourceId;
  if(catchUp){pending.push({kind,sourceId:custodyId,input});return;}
  bundle.records.push({namespace,kind,sourceId:custodyId,payload:input,payloadHash:sha256(canonicalJson(input)),artifactHash:origin.sha256,location:{artifact:origin.name}});
 }
 const profileId=stableId(user.uri);const profileReason=snapshot.profile?`Existing host profile retained: name ${user.name} → ${snapshot.profile.name}; zone ${user.timezone} → ${snapshot.profile.timezone}; handle ${user.slug} → ${snapshot.profile.handle}.`:'Name, source scheduling handle and chosen timezone retained.';
 let profile:NativeValue|undefined;
 if(acuity){
  if(!known('profile',user.uri))record('profile',user.uri,user,[]);
  const claimed=snapshot.clients??new Set<string>(),retained=new Set<string>();
  for(const client of acuity.clients){
   if(known('client',client.id)&&!retained.has(client.id)){
    alreadyHere.clients=(alreadyHere.clients??0)+1;
    retained.add(client.id);
    existingRows.push({kind:'clients',sourceId:identityOf('client',client.id),name:'Acuity client',outcome:'skipped',reason:'Already in Dial; kept unchanged.'});
    continue;
   }
   const mapped=mapAcuityClient(client,claimed,asOf);
   record('client',client.id,{email:client.email,acuityErasureUri:client.id.includes('/clients/')?client.id:undefined,row:client.original},mapped.accounting,mapped.value,client.file);
  }
  for(const item of acuity.reports)record('acuity-report',`${item.id}/${acuityReview}`,{},item.items,undefined,item.file);
 }else if(known('profile',user.uri)){alreadyHere.profile++;if(choices.zone&&choices.zone!==snapshot.profile?.timezone)throw new Error('Change your saved host timezone in Profile before adopting that schedule zone.');}
 else{
  if(!snapshot.profile){safeText(user.name,120,'Host name');if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(user.slug)||user.slug.length>80)throw new Error('Source handle is invalid; save a valid Dial host profile first.');profile={tables:{host_profiles:[{id:profileId,singleton_key:'default',handle:user.slug,name:user.name,title:'',biography:'',timezone:zone,created_at:asOf,updated_at:asOf}],profile_focus_areas:[],social_proof_entries:[]}};}
  else if(choices.zone&&choices.zone!==snapshot.profile.timezone)throw new Error('Change your saved host timezone in Profile before adopting that schedule zone.');
  record('profile',user.uri,user,[{kind:'profile',sourceId:user.uri,name:user.name,outcome:profile?'imported':'skipped',reason:profileReason}],profile);
 }
 const events=new Map<string,NativeValue>();
 for(const raw of data.event_types){
  const payload={event:raw,schedules:data.event_availability.filter(s=>s.event_type===raw.uri)};
  if(known('event',raw.uri)){
   // Already here: left exactly as Dial holds it now; new bookings on it use that event.
   alreadyHere.eventTypes++;
   if(acuity)existingRows.push({kind:'eventTypes',sourceId:identityOf('event',raw.uri),name:'Acuity appointment type',outcome:'skipped',reason:'Already in Dial; kept unchanged.'});
   const current=snapshot.events.get(stableId(raw.uri));if(current)events.set(raw.uri,{tables:{event_types:[current]}});
   continue;
  }
  const mapped=mapEvent(raw,data,choices,snapshot,zone,asOf,Boolean(acuity));record('event',raw.uri,payload,mapped.accounting,mapped.value);if(mapped.value)events.set(raw.uri,mapped.value);
 }
 if(nonces.length!==data.scheduled_events.length)throw new Error('Upload booking entropy does not match the source.');
 const calendars=new Set(acuity?data.scheduled_events.flatMap(item=>{
  const extra=item.acuity as {calendar:string;reason:string};
  return extra.calendar&&!extra.reason&&item.status==='active'&&item.start_time>asOf?[extra.calendar]:[];
 }):[]);
 const acuityCalendar=choices.acuityCalendar??(calendars.size===1?[...calendars][0]:undefined);
 const {differences,rescheduleTargets}=catchUp&&(!acuity||acuity.appointmentFiles)?sourceDifferences(data,catchUp.imported,asOf,!acuity):{differences:[],rescheduleTargets:new Set<string>()};
 for(const [index,raw] of [...data.scheduled_events].sort((a,b)=>a.start_time.localeCompare(b.start_time)||a.uri.localeCompare(b.uri)).entries()){
  const invitees=data.invitees.filter(i=>i.event===raw.uri);
  if(known('booking',raw.uri)){
   alreadyHere.bookings++;
   if(acuity)existingRows.push({kind:'bookings',sourceId:identityOf('booking',raw.uri),name:'Acuity appointment',outcome:'skipped',bookingOutcome:'alreadyHere',reason:'Already in Dial; kept unchanged.'});
   continue;
  }
  if(rescheduleTargets.has(raw.uri)){
   // The moved booking's person is already here; keep only the new time, not a second copy of them.
   record('booking',raw.uri,{event:{uri:raw.uri,event_type:raw.event_type,status:raw.status,start_time:raw.start_time,end_time:raw.end_time}},[{kind:'bookings',sourceId:raw.uri,name:raw.name??'Booking',startAt:raw.start_time,outcome:'skipped',bookingOutcome:'movedAtSource',reason:'The source moved an imported booking to this time. It is listed under differences: keep the Dial booking or reschedule it in Dial.'}]);
   continue;
  }
  const token=await deriveOpaqueToken(nonces[index],secret,'dial.move-in.manage.v1');const tokenHash=await hashToken(token,secret);
  const mapped=mapBooking(raw,data,events,snapshot,zone,asOf,tokenHash,context.authorization.principalId,acuity?{calendar:acuityCalendar}:undefined);
  record('booking',raw.uri,{event:raw,invitees},[mapped.accounting],mapped.value);
 }
 const links=data.event_types.flatMap(raw=>{const url=schedulingUrl(raw);return url?[{eventTypeId:stableId(raw.uri),url}]:[];});
 // A catch-up of bytes another import already saved is a new review: its metadata is its own source record.
 const metadataId=sha256(canonicalJson(catchUp?['catch-up',acuityReview??capture,asOf]:bundle.artifacts.map(a=>({name:a.name,sha256:a.sha256}))));
 record('metadata',metadataId,{asOf,zone,choices,mode:catchUp?'catch-up':'first',...(acuity?{format:'acuity'}:{}),capture,capturedAt,sourceUser:{name:user.name,timezone:user.timezone,slug:user.slug},alreadyHere,links,differences},existingRows);
 if(catchUp){
  // The plan keeps an extract of only the records this catch-up reviews, plus the hash-only manifest.
  const name='catch-up-records.json',bytes=new TextEncoder().encode(canonicalJson({capturedAt,records:pending.map(item=>({kind:item.kind,sourceId:item.sourceId,raw:(item.input as {raw:unknown}).raw}))}));
  const extract=await readFileSource({paginationCursorPolicy:'page-token-v1',namespace,name,bytes,format:'json',parse:value=>({kind:'page',sourceId:name,payload:value})},{...importLimits,maxRecordBytes:importLimits.maxBytes});
  const manifest=bundle.artifacts.find(a=>a.name==='manifest.json');if(!manifest&&!acuity)throw new Error('Select manifest.json together with all response files.');
  bundle.artifacts=manifest?[...extract.artifacts,manifest]:[...extract.artifacts];
  bundle.records=pending.map(item=>({namespace,kind:item.kind,sourceId:item.sourceId,payload:item.input,payloadHash:sha256(canonicalJson(item.input)),artifactHash:extract.artifacts[0].sha256,location:{artifact:name}}));
 }
 const plan=await planD1Import(bundle,{version:'1',map:source=>({effects:effects.has(source.sourceId)?[effects.get(source.sourceId)!]:[],unmapped:(source.payload as {accounting:Accounting[]}).accounting.filter(a=>a.outcome!=='imported').map(a=>({field:a.kind,reason:a.reason}))})},context);
 return {plan};
}
type Metadata={raw?:{asOf?:string;zone?:string;mode?:'first'|'catch-up';capturedAt?:string;sourceUser?:{name:string;timezone:string;slug:string};alreadyHere?:{profile:number;eventTypes:number;bookings:number;clients?:number}}};
export function reportFromPlan(plan:ImportPlan,state='preview',differences:Difference[]=[]){
 const metadata=plan.entries.find(e=>e.source.kind==='metadata')?.source.payload as Metadata|undefined;
 const items=plan.entries.flatMap(e=>e.erased?[]:((e.source.payload as {accounting?:Accounting[]}).accounting??[]));
 const counts:Record<string,{read:number;imported:number;changed:number;skipped:number;rejected:number}>={};
 for(const kind of ['profile','eventTypes','questions','locations','availability','overrides','settings','bookings',...(metadata?.raw?.alreadyHere?.clients===undefined?[]:['clients','calendars'])])counts[kind]={read:0,imported:0,changed:0,skipped:0,rejected:0};
 for(const item of items){counts[item.kind].read++;counts[item.kind][item.outcome]++;}
 const bookingCounts={read:0,toImport:0,past:0,cancelled:0,severalInvitees:0,skippedEvent:0,overlapping:0,invalid:0,movedAtSource:0,...(metadata?.raw?.alreadyHere?.clients===undefined?{}:{alreadyHere:0})};for(const item of items)if(item.kind==='bookings'){bookingCounts.read++;const outcome=item.bookingOutcome??'invalid';bookingCounts[outcome]=(bookingCounts[outcome]??0)+1;}
 const user=(plan.entries.find(e=>e.source.kind==='profile')?.source.payload as {raw?:{name?:string;timezone?:string;slug?:string}}|undefined)??{raw:metadata?.raw?.sourceUser};
 // Records already here are indexed without accounting; only reviewed new records offer choices.
 const reviewed=plan.entries.filter(e=>e.source.kind==='event'&&((e.source.payload as {accounting?:Accounting[]}).accounting??[]).length);
 return reportV2.parse({version:2,evidence:'synthetic-only',state,mode:metadata?.raw?.mode??'first',capturedAt:captureFacts(plan).capturedAt,alreadyHere:metadata?.raw?.alreadyHere??{profile:0,eventTypes:0,bookings:0},sourceUser:{name:user?.raw?.name??'',timezone:user?.raw?.timezone??'',handle:user?.raw?.slug??''},asOf:metadata?.raw?.asOf??'',hostZone:metadata?.raw?.zone??'',fingerprint:plan.fingerprint,counts,bookingCounts,items,differences,events:reviewed.map(e=>({sourceId:e.source.sourceId,mapped:e.effects[0]?.value??null})),erasedRecords:plan.entries.filter(e=>e.erased).length});
}
