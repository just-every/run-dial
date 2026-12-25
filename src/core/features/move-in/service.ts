import { createD1ImportJob, readD1ImportJob, resumeD1Import, undoD1Import, rollbackD1Import, readD1ImportUndoReport, type D1ImportContext, type ImportPlan, canonicalJson, sha256 } from '../../../../modules/import-kit/src/d1/index.ts';
import { guardErasedSources } from '../../../../modules/import-kit/src/d1/erasure-claims.ts';
import { stored } from '../../../../modules/import-kit/src/d1/jobs.ts';
import type { SessionRecord } from '../operators';
import { liveOffer } from '../booking-links';
import { activeHoldStates } from '../payments';
import { personOfBooking, personOfEvent } from '../../shared/people-sql';
import type { PeopleRepository } from '../host-profile';
import { PublicAbuseRepository } from '../public-abuse';
import { importTargets, plannedPerson, timeFree } from './targets';
import { ownersOf, personNamed, type PlannedOwners } from './owners';
import { planMoveIn, reportFromPlan, captureIdentity } from './planning';
import { readSavedFiles, type SavedFile } from './source';
import { reviewedApplication } from './application';
import { issueUploadIdentity, verifyUploadIdentity } from './upload-identity.mjs';
import { uploadGeneration, fenceUploadGeneration } from './upload-generation';
import { guardErasedInvitees, guardErasedPlan, fenceErasedInvitees } from './erased-invitees';
import { reserveSourceContext } from './source-claims';
import { canonicalZone, type Choices, type Host, type NativeValue, type Row, type Snapshot } from './model';
import { captureMode } from './catch-up';
import { importedBookings, type SourceDifference } from './differences';
import { captureFacts, plannedOwners, recordFacts, forgetFacts } from './facts';
import { describeDifferences, latestCatchUps, storedDifferences } from './difference-report';
import { paymentsIn, writePayments } from './payments';
import { waitingIn } from './not-held';
import { agentReport } from './agent-report';
import { compareHistory, nothingToCompare } from './comparison';
import { savedHistory, comparedRules, comparedPeriod, type ComparedRange } from './comparison-source';
/** An owner or admin in the app, or a company agent working for a workspace owner. */
export type MoveInActor=Pick<SessionRecord,'id'|'sessionId'>|{id:string;agent:true};
const uploadSession=(actor:MoveInActor)=>'agent' in actor?'agent':actor.sessionId;
const running="EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role='owner') AND EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0)";
export function importContext(db:D1Database,session:MoveInActor):D1ImportContext{
 return {destination:'dial',namespace:'saved-schedule',mappingVersion:'1',storage:{database:db,targets:importTargets},batchSize:2,maxBatches:1,reversalPolicy:'preserve-conflicts',
 // D1 permits 1000 queries per paid invocation; kit accounts all SQL; two source entities bound native statement expansion.
 // https://developers.cloudflare.com/d1/platform/limits/
 authorization:{principalId:session.id,predicate:()=>'agent' in session?{sql:running,params:[session.id]}:({sql:"EXISTS(SELECT 1 FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id WHERE s.id=? AND o.id=? AND o.status='active' AND o.role IN ('owner','admin') AND s.operator_version=o.version AND s.revoked_at IS NULL AND s.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER))",params:[session.sessionId,session.id]})}};
}
export class MoveInService{
 constructor(private readonly db:D1Database,private readonly secret:string,private readonly origin:string,private readonly people:Pick<PeopleRepository,'list'>){}
 async snapshot():Promise<Snapshot>{
  const profile=await this.db.prepare("SELECT * FROM host_profiles WHERE singleton_key='default'").first<Row>();
  const slugs=(await this.db.prepare('SELECT slug FROM event_types').all<{slug:string}>()).results.map(r=>r.slug);
  const busy=(await this.db.prepare(`SELECT b.id,o.start_at AS start,o.end_at AS end,o.occupied_start_at AS occupiedStart,o.occupied_end_at AS occupiedEnd,${personOfBooking('b.id')} AS person FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id WHERE b.state IN ('confirmed','rescheduled') AND o.is_current=1 AND o.blocks_time=1`).all<Snapshot['busy'][number]>()).results;
  // Times somebody is paying for, has been offered or has asked for are taken on that person's calendar while that lasts.
  busy.push(...(await this.db.prepare(`SELECT h.id,h.start_at AS start,h.end_at AS end,h.occupied_start_at AS occupiedStart,h.occupied_end_at AS occupiedEnd,'paying' AS hold,${personOfEvent('h.event_type_id')} AS person FROM payment_holds h WHERE h.state IN ${activeHoldStates}
   UNION ALL SELECT l.id,json_extract(s.value,'$.startAt'),json_extract(s.value,'$.endAt'),json_extract(s.value,'$.occupiedStartAt'),json_extract(s.value,'$.occupiedEndAt'),'offered',${personOfEvent('l.event_type_id')} FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id, json_each(l.offered_slots_json) s WHERE ${liveOffer}
   UNION ALL SELECT a.id,a.start_at,a.end_at,a.occupied_start_at,a.occupied_end_at,'requested',${personOfEvent('a.event_type_id')} FROM booking_approval_requests a WHERE a.state='pending' AND a.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')`).all<Snapshot['busy'][number]>()).results);
  const existing=new Set((await this.db.prepare('SELECT id FROM move_in_targets').all<{id:string}>()).results.map(r=>r.id));
  const events=new Map((await this.db.prepare('SELECT * FROM event_types').all<Row>()).results.map(row=>[String(row.id),row]));
  const owners=new Map((await this.db.prepare('SELECT x.event_type_id AS event,p.id FROM api_event_hosts x JOIN api_hosts p ON p.id=x.host_id AND p.handle IS NOT NULL').all<{event:string;id:string}>()).results.map(row=>[row.event,row.id]));
  const holders=new Map((await this.db.prepare(`SELECT b.id,b.state,${personOfBooking('b.id')} AS person FROM move_in_targets t JOIN bookings b ON b.id=t.id WHERE t.kind='booking'`).all<{id:string;state:string;person:string|null}>()).results.map(row=>[row.id,{person:row.person,cancelled:row.state==='cancelled'}]));
  return {profile,slugs,busy,existing,events,owners,holders,people:await this.hosts()};
 }
 private async hosts():Promise<Host[]>{return (await this.people.list()).filter(person=>!person.removedAt);}
 /** The answer an agent acts on, with the names of the people its plan fills. */
 private async named(plan:ImportPlan,report:ReturnType<typeof reportFromPlan>){return agentReport(plan,report,await this.people.list());}
 async preview(files:SavedFile[],choices:Choices,asOf:string,session:MoveInActor,uploadIdentity?:string,applying=false){
  const source=await readSavedFiles(files),context=importContext(this.db,session);
  await guardErasedInvitees(context.destination,source.data.invitees.map(invitee=>invitee.uri),this.db);
  // The plan names an added person by id, and the first person by leaving them out.
  const hosts=await this.hosts(),{person:given,...rest}=choices,person=given===undefined?null:personNamed(hosts,given)?.id??null;choices={...rest,...(person?{person}:{})};
  const previous=(await this.db.prepare("SELECT id,operation_key FROM ik_jobs WHERE principal_id=? AND destination='dial' ORDER BY rowid DESC").bind(session.id).all<{id:string;operation_key:string}>()).results;
  const identity=(artifacts:typeof source.bundle.artifacts)=>canonicalJson(artifacts.map(a=>({name:a.name,sha256:a.sha256,size:a.size})).sort((a,b)=>a.name.localeCompare(b.name)));
  let existing:ImportPlan|undefined,operationKey:string|undefined;const finished:Array<ReturnType<typeof captureFacts>&{owners:PlannedOwners}>=[];
  for(const row of previous){await readD1ImportJob(row.id,context);const {job,plan}=await stored(row.id,context),facts=captureFacts(plan);if(job.state==='completed')finished.push({...facts,owners:plannedOwners(plan)});if(identity(plan.source.artifacts)!==identity(source.bundle.artifacts)&&facts.capture!==captureIdentity(source.bundle.artifacts))continue;
   if(plan.entries.some(e=>e.erased))throw new Error('This saved source contains erased personal data and cannot be replayed.');
   if(job.state==='undone'||job.state==='rolled_back'){
    const undo=await readD1ImportUndoReport(job.id,context,{limit:1000});
    if(undo.dispositions.some(item=>item.disposition==='retained'))throw new Error(`This import retained edited records or their required parents during undo. Reimport is blocked to preserve them. Open saved import ${job.id} to review retained conflicts; no new source copy was saved.`);
    continue;
   }
   if(facts.person!==person)throw new Error("These files are already saved for another person's calendar. Undo that import first, or name that person. Nothing was saved.");
   existing=plan;operationKey=row.operation_key;break;
  }
  if(applying&&!uploadIdentity)throw new Error('Review an uploaded source before applying.');
  const generation=await uploadGeneration(context);
  const binding={owner:session.id,session:uploadSession(session),source:sha256(identity(source.bundle.artifacts)),asOf,generation,bookingCount:source.data.scheduled_events.length};
  const upload=uploadIdentity?await verifyUploadIdentity(uploadIdentity,this.secret,binding):await issueUploadIdentity(this.secret,{...binding,asOf:existing?reportFromPlan(existing).asOf:asOf});
  if(existing){const report=reportFromPlan(existing,'already here');report.items=report.items.map(item=>({...item,reason:`Already here. ${item.reason}`}));return {plan:existing,report,uploadIdentity:upload.identity,generation,operationKey};}
  const mode=await captureMode(this.db,source.data,person);
  if(mode.mode==='catch-up'){
   // New event types of a catch-up go to the person named, so a wrong name would put clients on the wrong calendar.
   const before=finished.find(facts=>facts.handle===mode.account),whose=before&&before.person!==person?hosts.find(host=>before.person?host.id===before.person:host.first):undefined;
   if(whose)throw new Error(`This old account moved in for ${whose.name}. Catch it up for the same person; an agent can give single event types to somebody else. Nothing was saved.`);
  }
  // Newest first. Only this account's own moves say whose its types are: every colleague's files name the shared ones.
  const owners:PlannedOwners=mode.mode==='catch-up'?Object.assign({},...finished.filter(facts=>facts.handle===mode.account).reverse().map(facts=>facts.owners)):{};
  const catchUp=mode.mode==='catch-up'?{account:mode.account,imported:await importedBookings(this.db,mode.account),owners}:undefined;
  const {plan}=await planMoveIn(files,choices,asOf,await this.snapshot(),context,this.secret,upload.nonces,mode.known,catchUp);
  await guardErasedSources(plan,this.db);await guardErasedPlan(plan,this.db);await reserveSourceContext(plan,context);
  return {plan,report:reportFromPlan(plan,'preview',await describeDifferences(this.db,captureFacts(plan).differences,paymentsIn(plan))),uploadIdentity:upload.identity,generation};
 }
 async apply(files:SavedFile[],choices:Choices,asOf:string,fingerprint:string,acknowledged:boolean,session:MoveInActor,uploadIdentity?:string){
  if(!acknowledged)throw new Error('Acknowledge losses, rejected overlaps and changed values before applying.');
  const {plan,generation,operationKey}=await this.preview(files,choices,asOf,session,uploadIdentity,true);if(plan.fingerprint!==fingerprint)throw new Error('The source or destination changed. Review a fresh preview.');
  // A replay keys on the stored job's operation key: a redaction rewrites that job's fingerprint but not its key.
  const reviewed=await reviewedApplication(importContext(this.db,session),fingerprint);
  const context=fenceErasedInvitees(fenceUploadGeneration(await reserveSourceContext(plan,operationKey?{...reviewed,operationKey}:reviewed),generation),plan);
  const job=await createD1ImportJob(plan,context);await recordFacts(this.db,job.id,captureFacts(plan));return this.read(job.id,session);
 }
 async read(id:string,session:MoveInActor){const context=importContext(this.db,session);const job=await readD1ImportJob(id,context);const {plan}=await stored(id,context);return {job,report:reportFromPlan(plan,job.state,await storedDifferences(this.db,id,job.state==='undone'||job.state==='rolled_back'?[]:paymentsIn(plan))),...(job.state==='undone'?{undo:await readD1ImportUndoReport(job.id,context,{limit:1000})}:{})};}
 async resume(id:string,session:MoveInActor,maxBatches=1){await resumeD1Import(id,{...importContext(this.db,session),maxBatches});const result=await this.read(id,session);
  // An undo can finish over several resumes; its capture facts leave with it.
  if(result.job.state==='undone'||result.job.state==='rolled_back')await this.forget(id,session);
  if(result.job.state==='completed'){
  // Compared by reading each saved record, which has no limit on how many several people bring in together.
  const context=importContext(this.db,session),{plan}=await stored(id,context),rows=await importTargets.list(this.db,context.destination);
  for(const entry of plan.entries)for(const effect of entry.effects){const actual=rows.filter(row=>row.targetKind===effect.targetKind&&row.targetId===effect.targetId);if(actual.length!==1||canonicalJson(actual[0].value)!==canonicalJson(effect.value))throw new Error('Import reconciliation failed: native data differs from reviewed data.');}
  // New event types exist only now, so their old scheduling links are recorded at completion.
  await recordFacts(this.db,id,captureFacts(plan));
  if(!await this.caughtUpSince(id))await this.db.batch(writePayments(this.db,paymentsIn(plan)));
 }return this.read(id,session);}
 /** Whether a later capture of the same old account is in Dial. It was read against this one. */
 private async caughtUpSince(id:string){
  return Boolean(await this.db.prepare("SELECT 1 FROM move_in_captures mine JOIN ik_jobs own ON own.id=mine.job_id JOIN move_in_captures c ON c.source_handle=mine.source_handle JOIN ik_jobs j ON j.id=c.job_id WHERE mine.job_id=? AND j.rowid>own.rowid AND j.state NOT IN ('undone','rolled_back') LIMIT 1").bind(id).first());
 }
 /** What a move wrote beside its records leaves with it, and each visit gets back the payment it had. Asked again, it changes nothing: a
  * later move can have written the same payment. */
 private async forget(id:string,session:MoveInActor){
  if(!await this.db.prepare('SELECT 1 FROM move_in_captures WHERE job_id=?').bind(id).first())return;
  const {plan}=await stored(id,importContext(this.db,session));await forgetFacts(this.db,id,writePayments(this.db,paymentsIn(plan),true));
 }
 /** Take back a finished import, or discard one that has not finished; the kit keeps the two apart. */
 async undo(id:string,session:MoveInActor,maxBatches=1){const context={...importContext(this.db,session),maxBatches},{state}=await readD1ImportJob(id,context);
  // A catch-up stands on every move of its account before it: with one of those taken out first, its bookings hold an event type back, the
  // account cannot move in again, and a payment it changed is not put back.
  if(!['undoing','undone','rolling_back','rolled_back'].includes(state)&&await this.caughtUpSince(id))throw new Error('Undo every later catch-up of this old account first, the newest first. Nothing was changed.');
  const job=await (['completed','undoing','undone'].includes(state)?undoD1Import:rollbackD1Import)(id,context);if(job.state==='undone'||job.state==='rolled_back')await this.forget(id,session);return {...await this.read(id,session),undo:await readD1ImportUndoReport(job.id,importContext(this.db,session),{limit:1000})};} /** Read a capture for an agent: the person's review, with the times to keep free and the old links. */
 async agentPreview(files:SavedFile[],choices:Choices,asOf:string,session:MoveInActor){
  const {plan,report}=await this.preview(files,choices,asOf,session);return this.named(plan,report);
 }
 /** What Dial would have done with the old scheduler's own bookings in a period already gone by: the saved captures, or
  * the files given. Reads only; what it is given is not kept. */
 async compare(range:ComparedRange,now:Date,session:MoveInActor,given?:{files:SavedFile[];choices:Choices}){
  const context=importContext(this.db,session),snapshot=await this.snapshot(),named=range.person??given?.choices.person,who=named===undefined?null:personNamed(snapshot.people,named);
  const source=given?await readSavedFiles(given.files):undefined;
  if(source)await guardErasedInvitees(context.destination,source.data.invitees.map(invitee=>invitee.uri),this.db);
  const saved=source?undefined:await savedHistory(this.db,context,who?.id??null),history=source?{data:source.data,capturedAt:source.capturedAt,erased:0,saved:false,choices:given!.choices,owners:{},
   unjudged:new Set(source.losses.filter(loss=>loss.field==='$booking').map(loss=>loss.sourceId)),seenAt:new Map(source.data.scheduled_events.map(event=>[event.uri,source.capturedAt]))}:saved;
  const zone=canonicalZone(who?.timezone??history?.choices.zone??String(snapshot.profile?.timezone??history?.data.user[0].timezone??'UTC'))??'UTC',period=comparedPeriod(range,zone,now);
  // Until setup is finished the owner's settings open under /setup, and /app would send them away from this answer.
  const finished=await this.db.prepare("SELECT 1 FROM operator_setup_identity WHERE singleton_key='default' AND onboarding_completed_at IS NOT NULL").first();
  const url=`${this.origin}/${finished?'app':'setup'}/settings?from=${period.fromDate}&through=${period.throughDate}${who?`&person=${who.handle}`:''}#old-scheduler`,ranAt=now.toISOString();
  if(!history)return nothingToCompare(period,zone,url,ranAt);
  // One person's rules are replayed at a time, so visits that go to somebody else are left out and counted.
  const ownerOf=ownersOf(history.data,source?history.choices:{},snapshot,history.owners),mine=(eventType:string)=>{const {person,left}=ownerOf(eventType);return (person?.id??null)===(who?.id??null)&&!left;},all=history.data.scheduled_events;
  history.data={...history.data,event_types:history.data.event_types.filter(type=>mine(type.uri)),scheduled_events:all.filter(event=>mine(event.event_type))};
  const others=all.filter(event=>!mine(event.event_type)&&Date.parse(event.start_time)>=Date.parse(period.from)&&Date.parse(event.start_time)<Date.parse(period.to)).length;
  const {rules,otherLimits}=await comparedRules(this.db,history.data,history.choices,zone,period);
  const own=await this.db.prepare(`SELECT count(*) AS n FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id WHERE b.imported=0 AND o.start_at>=? AND o.start_at<? AND ${personOfBooking('b.id')} IS ?`).bind(period.from,period.to,who?.id??null).first<{n:number}>();
  const stopped=await new PublicAbuseRepository(this.db).blockedAmong(history.data.invitees.map(invitee=>invitee.email));
  return compareHistory(history,rules,zone,period,{who:who?.name??null,stopped,ownBookings:own?.n??0,others,otherLimits,url,ranAt});
 }
 /** Save a review without a person's upload step: the plan is stored, and nothing in the schedule changes. */
 async prepare(files:SavedFile[],choices:Choices,asOf:string,session:MoveInActor){
  const {plan,report,uploadIdentity}=await this.preview(files,choices,asOf,session);
  return this.apply(files,choices,report.asOf,plan.fingerprint,true,session,uploadIdentity);
 }
 /** Start times this plan still has to bring in that Dial has booked or put on hold since it was reviewed. */
 async takenSince(id:string,session:MoveInActor){
  const {plan}=await stored(id,importContext(this.db,session)),taken:string[]=[];
  for(const effect of plan.entries.filter(entry=>!entry.erased).flatMap(entry=>entry.effects)){
   if(effect.targetKind!=='booking')continue;
   const {tables}=effect.value as unknown as NativeValue,[occurrence]=tables.booking_occurrences,free=timeFree(occurrence,plannedPerson(tables));
   const clash=await this.db.prepare(`SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM move_in_targets WHERE kind='booking' AND id=?) AND NOT (${free.sql})`).bind(effect.targetId,...free.params??[]).first();
   if(clash)taken.push(String(occurrence.start_at));
  }
  return taken.sort();
 }
 /** The job with the source times and old links its report leaves out. */
 async agentRead(id:string,session:MoveInActor){
  const {job,report}=await this.read(id,session),{plan}=await stored(id,importContext(this.db,session));
  return {job,...await this.named(plan,report)};
 }
 async list(session:MoveInActor){return (await this.db.prepare("SELECT j.id,j.state,j.checkpoint,j.total,COALESCE(c.mode,'first') AS mode FROM ik_jobs j LEFT JOIN move_in_captures c ON c.job_id=j.id WHERE j.principal_id=? AND j.destination='dial' ORDER BY j.rowid DESC").bind(session.id).all()).results;}
 /** Imports applied before this version recorded no native capture facts; derive them once from the operator's own retained plans. */
 async backfill(session:MoveInActor){
  const context=importContext(this.db,session);
  const pending=(await this.db.prepare("SELECT id FROM ik_jobs j WHERE principal_id=? AND destination='dial' AND state='completed' AND NOT EXISTS(SELECT 1 FROM move_in_captures c WHERE c.job_id=j.id) ORDER BY rowid").bind(session.id).all<{id:string}>()).results;
  for(const {id} of pending){await readD1ImportJob(id,context);const {plan}=await stored(id,context);await recordFacts(this.db,id,captureFacts(plan),false);}
 }
 /** The operator keeps the Dial booking as it is: records the decision and changes nothing else. */
 async keep(bookingId:string){
  const result=await this.db.prepare("UPDATE move_in_differences SET decision='kept',decided_at=? WHERE booking_id=? AND kind<>'unchanged' AND decision IS NULL").bind(new Date().toISOString(),bookingId).run();
  return result.meta.changes>0;
 }
 /** The undecided difference of the newest catch-up that compared this booking. */
 async openDifference(bookingId:string){
  const row=await this.db.prepare("SELECT d.job_id AS jobId,d.booking_id AS bookingId,d.kind,d.source_start_at AS sourceStartAt,d.source_end_at AS sourceEndAt,d.decision FROM move_in_differences d JOIN move_in_captures c ON c.job_id=d.job_id WHERE d.booking_id=? ORDER BY c.recorded_at DESC,c.rowid DESC LIMIT 1").bind(bookingId).first<SourceDifference&{jobId:string;decision:'kept'|'released'|null}>();
  if(!row)return undefined;const [described]=await describeDifferences(this.db,[row]);
  return described&&!described.resolved?{...described,sourceEndAt:row.sourceEndAt}:undefined;
 }
 async openDifferences(){
  return (await Promise.all((await latestCatchUps(this.db)).map(({jobId})=>storedDifferences(this.db,jobId)))).flat().filter(item=>!item.resolved);
 }
 /** Every saved move with the fingerprint that names its reviewed plan. */
 async agentJobs(session:MoveInActor){return (await this.db.prepare("SELECT j.id AS jobId,j.fingerprint,j.state,j.checkpoint AS done,j.total,COALESCE(c.mode,'first') AS mode FROM ik_jobs j LEFT JOIN move_in_captures c ON c.job_id=j.id WHERE j.principal_id=? AND j.destination='dial' ORDER BY j.rowid DESC").bind(session.id).all()).results;}
 /** What the applied captures hold that Dial does not: old links without a page here, and future times nobody may book. */
 async leftAtSource(session:MoveInActor,now:string){
  const jobs=(await this.db.prepare("SELECT id FROM ik_jobs WHERE principal_id=? AND destination='dial' AND state='completed' ORDER BY rowid DESC").bind(session.id).all<{id:string}>()).results;
  const existing=new Set((await this.db.prepare('SELECT id FROM event_types').all<{id:string}>()).results.map(row=>row.id)),links=new Set<string>(),accounts=new Set<string>();
  // Newest capture first, and nothing a later one brought in after all.
  // A visit on one person's calendar is still to be kept free on the other's.
  const first=(await this.people.list()).find(person=>person.first)?.id,on=(id:string,person:string|null|undefined)=>`${person&&person!==first?person:''}:${id}`;
  const seen=new Set((await this.db.prepare(`SELECT t.id,${personOfBooking('t.id')} AS person FROM move_in_targets t WHERE t.kind='booking'`).all<{id:string;person:string|null}>()).results.map(row=>on(row.id,row.person))),notHeld:Array<ReturnType<typeof agentReport>['notHeld'][number]&{capturedAt:string|null}>=[];
  for(const {id} of jobs){
   const {plan}=await stored(id,importContext(this.db,session)),report=await this.named(plan,reportFromPlan(plan)),facts=captureFacts(plan);
   // The newest capture of each old account says which of its links are left, and which bookings still wait to be held.
   const superseded=accounts.has(facts.handle)?waitingIn(plan):new Set<string>();
   if(!accounts.has(facts.handle))for(const link of facts.links)if(!existing.has(link.eventTypeId))links.add(link.url);
   accounts.add(facts.handle);
   for(const item of report.notHeld){
    if(item.bookingId){const key=on(item.bookingId,item.person?.id);if(seen.has(key)||superseded.has(item.bookingId))continue;seen.add(key);}
    if(!item.keepFreeUntil||item.keepFreeUntil>now)notHeld.push({...item,capturedAt:report.capturedAt});
   }
  }
  return {oldLinksWithoutDialPage:[...links],notHeld};
 }
 /** The coming visits the old scheduler alone knows: those Dial does not hold, and new times nobody settled yet. */
 async aheadAtSource(notHeld:Array<{endAt:string|null}>,now:string){
  return {notHeld:notHeld.length,ends:[...notHeld.map(item=>item.endAt),...(await this.openDifferences()).map(item=>item.sourceStartAt)].filter((end):end is string=>end!==null&&end>now)};
 }
 /** Release applies only to an undecided "cancelled at source" difference of a booking still holding time. */
 async releasable(bookingId:string){
  return Boolean(await this.db.prepare("SELECT 1 FROM move_in_differences d JOIN bookings b ON b.id=d.booking_id WHERE d.booking_id=? AND d.kind='cancelled' AND d.decision IS NULL AND b.imported=1 AND b.state IN ('confirmed','rescheduled')").bind(bookingId).first());
 }
 async released(bookingId:string){await this.db.prepare("UPDATE move_in_differences SET decision='released',decided_at=? WHERE booking_id=? AND kind='cancelled' AND decision IS NULL").bind(new Date().toISOString(),bookingId).run();}
}
