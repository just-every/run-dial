import { sourceIdentity } from '../../../../modules/import-kit/src/provenance/identity.ts';
import { stableId } from './model';
import { namespace, type SourceData } from './source';
import { personOfBooking, personOfEvent } from '../../shared/people-sql';

export const destination='dial';
export const identityOf=(kind:'profile'|'event'|'booking',sourceId:string)=>sourceIdentity(destination,namespace,kind,sourceId);
export type CaptureMode={mode:'first'}|{mode:'catch-up';known:Set<string>};

/** Whose calendar an imported record is on. A profile only ever comes with the first person's. */
const personOfTarget=`CASE t.kind WHEN 'event' THEN ${personOfEvent('t.id')} WHEN 'booking' THEN ${personOfBooking('t.id')} END`;

/** A capture of the same source user as an applied import is a catch-up: every
 * record already saved there is matched by its source identity and left alone.
 * Each person's calendar comes from its own account: another person's import does not stand in the way.
 * Reads only the kit's hashed identity index, never another operator's plan. */
export async function captureMode(db:D1Database,data:SourceData,person:string|null):Promise<CaptureMode>{
 const live=(await db.prepare("SELECT state FROM ik_jobs WHERE destination=? AND namespace=? AND state NOT IN ('undone','rolled_back')").bind(destination,namespace).all<{state:string}>()).results;
 if(!live.length)return {mode:'first'};
 const profile=identityOf('profile',data.user[0].uri);
 const candidates=[profile,...data.event_types.map(e=>identityOf('event',e.uri)),...data.scheduled_events.map(e=>identityOf('booking',e.uri))];
 const rows=(await db.prepare("SELECT DISTINCT i.source_identity AS identity FROM ik_d1_plan_index i JOIN ik_jobs j ON j.id=i.job_id WHERE j.destination=? AND j.namespace=? AND j.state NOT IN ('undone','rolled_back') AND i.source_identity IN (SELECT value FROM json_each(?))").bind(destination,namespace,JSON.stringify(candidates)).all<{identity:string}>()).results;
 if(!rows.some(row=>row.identity===profile)&&live.every(job=>job.state==='completed')&&!await db.prepare(`SELECT 1 FROM move_in_targets t WHERE ${personOfTarget} IS ? LIMIT 1`).bind(person).first())return {mode:'first'};
 if(!rows.some(row=>row.identity===profile))throw new Error(`This capture is from a different source account (${data.user[0].slug}) than the saved import. Catch up only with a newer capture of the same account. Nothing was saved.`);
 if(live.some(job=>job.state!=='completed'))throw new Error('Source records are already saved in an import that has not finished. Finish or undo it before catching up. Nothing was saved.');
 const records=JSON.stringify([...data.event_types,...data.scheduled_events].map(record=>stableId(record.uri)));
 if(await db.prepare(`SELECT 1 FROM move_in_targets t WHERE t.kind<>'profile' AND t.id IN (SELECT value FROM json_each(?)) AND ${personOfTarget} IS NOT ? LIMIT 1`).bind(records,person).first())throw new Error("This source account already fills another person's calendar. Catch it up for that person. Nothing was saved.");
 return {mode:'catch-up',known:new Set(rows.map(row=>row.identity))};
}
