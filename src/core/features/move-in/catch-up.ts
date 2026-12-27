import { sourceIdentity } from '../../../../modules/import-kit/src/provenance/identity.ts';
import { namespace, type SourceData } from './source';
import { personOfBooking, personOfEvent } from '../../shared/people-sql';

export const destination='dial';
/** The file of a plan that keeps only the records its review added, in place of the capture itself. */
export const reviewedRecords='catch-up-records.json';
export const identityOf=(kind:'profile'|'event'|'booking',sourceId:string)=>sourceIdentity(destination,namespace,kind,sourceId);
/** `account` is the handle the old account moved in under, whatever its owner calls it now. */
export type CaptureMode={mode:'first';/** Records another person's old account brought in: a shared event type, or a visit two people hold together. */known:Set<string>}|{mode:'catch-up';known:Set<string>;account:string};

/** Whose calendar an imported record is on. A profile only ever comes with the first person's. */
const personOfTarget=`CASE t.kind WHEN 'event' THEN ${personOfEvent('t.id')} WHEN 'booking' THEN ${personOfBooking('t.id')} END`;

/** A capture of the same source user as an applied import is a catch-up: every
 * record already saved there is matched by its source identity and left alone.
 * People who each had an account of their own move in one after the other: another account is
 * a first move for a person whose calendar holds nothing from an old scheduler yet. A team's event type or a visit
 * with two hosts stands in both accounts, and stays with the move that saved it first.
 * Reads only the kit's hashed identity index, never another operator's plan. */
export async function captureMode(db:D1Database,data:SourceData,person:string|null):Promise<CaptureMode>{
 const live=(await db.prepare("SELECT id,state FROM ik_jobs WHERE destination=? AND namespace=? AND state NOT IN ('undone','rolled_back')").bind(destination,namespace).all<{id:string;state:string}>()).results;
 if(!live.length)return {mode:'first',known:new Set()};
 const {uri,slug}=data.user[0],profile=identityOf('profile',uri),finished=live.every(job=>job.state==='completed');
 const candidates=[profile,...data.event_types.map(e=>identityOf('event',e.uri)),...data.scheduled_events.map(e=>identityOf('booking',e.uri))];
 const rows=(await db.prepare("SELECT DISTINCT i.source_identity AS identity FROM ik_d1_plan_index i JOIN ik_jobs j ON j.id=i.job_id WHERE j.destination=? AND j.namespace=? AND j.state NOT IN ('undone','rolled_back') AND i.source_identity IN (SELECT value FROM json_each(?))").bind(destination,namespace,JSON.stringify(candidates)).all<{identity:string}>()).results;
 // An erased visit is left out like one that is here, also when Dial could never take it. The rest of the capture still comes in.
 const erased=(await db.prepare('SELECT identity FROM ik_d1_erased_sources WHERE destination=? AND identity IN (SELECT value FROM json_each(?))').bind(destination,JSON.stringify(candidates)).all<{identity:string}>()).results,known=new Set([...rows,...erased].map(row=>row.identity));
 if(!rows.some(row=>row.identity===profile)){
  if(!finished)throw new Error(`Another saved move has not finished, and Dial takes in one old account at a time. Finish or undo it, then look at ${slug} again. Nothing was saved.`);
  if(await db.prepare(`SELECT 1 FROM move_in_targets t WHERE ${personOfTarget} IS ? LIMIT 1`).bind(person).first())throw new Error(`This capture is from a different source account (${slug}) than the saved import. Catch up only with a newer capture of the same account.${person===null?" Settings fills the first person's calendar only; an agent can move in somebody else's.":""} Nothing was saved.`);
  // A catch-up finds its account's bookings by this handle, so two accounts cannot share one.
  if(await db.prepare('SELECT 1 FROM move_in_captures WHERE source_handle=? AND job_id IN (SELECT value FROM json_each(?)) LIMIT 1').bind(slug,JSON.stringify(live.map(job=>job.id))).first())throw new Error(`Another old account with the handle ${slug} has already moved in. Give each account a handle of its own in its files. Nothing was saved.`);
  return {mode:'first',known};
 }
 if(!finished)throw new Error('Source records are already saved in an import that has not finished. Finish or undo it before catching up. Nothing was saved.');
 const moved=await db.prepare("SELECT c.source_handle AS account FROM ik_d1_plan_index i JOIN ik_jobs j ON j.id=i.job_id JOIN move_in_captures c ON c.job_id=j.id WHERE i.source_identity=? AND j.destination=? AND j.namespace=? AND j.state='completed' ORDER BY c.recorded_at,c.rowid LIMIT 1").bind(profile,destination,namespace).first<{account:string}>();
 return {mode:'catch-up',known,account:moved?.account||slug};
}
