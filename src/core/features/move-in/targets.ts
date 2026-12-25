import type { D1TargetAdapter, D1Database, D1Sql, TargetRow, D1UndoEffect, D1UndoDependency } from '../../../../modules/import-kit/src/d1/index.ts';
import { insertJsonRows } from '../../../../modules/import-kit/src/d1/sets.ts';
import { canonicalJson, sha256 } from '../../../../modules/import-kit/src/provenance/identity.ts';
import { json, type NativeValue, type Row } from './model';
import { conjunction } from './native-predicates';
import { approvalHoldPredicate } from '../availability';
import { offeredHoldPredicate } from '../booking-links';
import { paymentHoldPredicate } from '../payments';
import { personOfBooking, personOfEvent } from '../../shared/people-sql';
import { assertCustodyColumns, includeCustodyTable } from './custody-tables';
const groups:Record<string,Record<string,string>>={
 profile:{host_profiles:'id',profile_focus_areas:'profile_id',social_proof_entries:'profile_id'},
 event:{event_types:'id',api_event_hosts:'event_type_id',ext_custom_field_values:'event_type_id',event_questions:'event_type_id',recurring_availability_windows:'event_type_id',availability_date_overrides:'event_type_id',availability_date_override_windows:'override_id IN (SELECT id FROM availability_date_overrides WHERE event_type_id',event_schedule_bindings:'event_type_id',booking_limit_policies:'scope',event_booking_policies:'event_type_id',event_correspondence:'event_type_id',booking_approval_requests:'event_type_id',booking_approval_tokens:'request_id IN (SELECT id FROM booking_approval_requests WHERE event_type_id',booking_links:'event_type_id',booking_link_tokens:'link_id IN (SELECT id FROM booking_links WHERE event_type_id'},
 booking:{bookings:'id',ext_custom_field_values:'booking_id',booking_occurrences:'booking_id',booking_answers:'booking_id',booking_manage_tokens:'booking_id',booking_history:'booking_id',booking_attendance:'booking_id',booking_calendar_conflicts:'booking_id',booking_presentation:'booking_id',booking_correspondence:'booking_id',booking_reschedule_requests:'booking_id',booking_request_history:'booking_id',booking_guests:'booking_id',booking_desk_money:'booking_id',booking_people:'booking_id',booking_links:'consumed_booking_id',booking_link_tokens:'link_id IN (SELECT id FROM booking_links WHERE consumed_booking_id'},
};
const parentTables:Record<string,{table:string;foreign:string}>={availability_date_override_windows:{table:'availability_date_overrides',foreign:'override_id'},booking_link_tokens:{table:'booking_links',foreign:'link_id'},booking_approval_tokens:{table:'booking_approval_requests',foreign:'request_id'}};
function scope(kind:string,table:string){const key=groups[kind]?.[table];if(!key)throw new Error('Unsupported import native table.');return key.includes(' IN ')?`${key}=?)`:`${key}=?`;}
// Search columns are a deterministic projection, not source-owned content.
// Keep old applied snapshots and undo guards comparable after the additive upgrade.
function sourceRows(table:string,rows:Row[]){
 // English is the unchanged additive default. Spanish remains owner-authored
 // content, and exact custody below guards absent language as English only.
 if(table==='event_types')return rows.map(row=>{if(row.confirmation_language!=='en')return row;const source={...row};delete source.confirmation_language;return source;});
 if(table==='bookings')return rows.map(row=>{const source={...row};delete source.invitee_name_folded;delete source.invitee_email_folded;return source;});
 // An imported booking names no message; one that a later change names stays visible to undo.
 if(table==='booking_history')return rows.map(row=>{if(row.message_json!==null)return row;const source={...row};delete source.message_json;return source;});
 // Saved source profiles have no avatar. Absent additive defaults are not an
 // authored change, while a later uploaded avatar or chosen country remains visible to undo.
 if(table==='host_profiles')return rows.map(row=>{const source={...row};if(row.country===null)delete source.country;if(row.avatar_key===null&&row.avatar_content_type===null){delete source.avatar_key;delete source.avatar_content_type;}return source;});
 return rows;
}
function value(row:TargetRow){return row.value as unknown as NativeValue;}
/** The added person a planned booking goes to, or null for the first person. */
export const plannedPerson=(tables:NativeValue['tables'])=>(tables.booking_people?.[0]?.host_id??null) as string|null;
const takesBookings=(person:string):D1Sql=>({sql:'EXISTS(SELECT 1 FROM api_hosts WHERE id=? AND handle IS NOT NULL AND removed_at IS NULL)',params:[person]});
/** True while no booking or live hold (approval, payment, offered time) in Dial overlaps a moved-in booking's time on the calendar of the person it goes to. */
export function timeFree(occurrence:Row,personId:string|null):D1Sql{
 const calendar={personId},from=String(occurrence.occupied_start_at),to=String(occurrence.occupied_end_at);
 const holds=[approvalHoldPredicate(calendar,from,to),paymentHoldPredicate(calendar,from,to),offeredHoldPredicate(calendar,from,to)];
 return {sql:`NOT EXISTS(SELECT 1 FROM booking_occurrences o JOIN bookings b ON b.id=o.booking_id WHERE o.is_current=1 AND o.blocks_time=1 AND b.state IN ('confirmed','rescheduled') AND o.start_at<? AND o.end_at>? AND ${personOfBooking('b.id')} IS ?) AND ${conjunction(holds.map(hold=>hold.sql))}`,params:[occurrence.end_at,occurrence.start_at,personId,...holds.flatMap(hold=>hold.params)]};
}
// Migration 0042 gives historical bookings a calendar obligation of 1. Recover
// the old representation only when its COMPLETE value matches retained custody;
// explicitly authored 0/1 and every later native edit keep their actual values.
function snapshot(tables:NativeValue['tables'],appliedHash:string|null){
 // Additive defaults belong to the historical representation only when the
 // complete retained snapshot proves that representation. Authored edits stay visible.
 const eventTables=tables.event_types?.every(row=>row.booking_horizon_mode==='calendar_days'&&row.booking_start_date===null&&row.booking_end_date===null)
  ? {...tables,event_types:tables.event_types.map(row=>{const source={...row};delete source.booking_horizon_mode;delete source.booking_start_date;delete source.booking_end_date;return source;})}:null;
 const eventVersions:NativeValue['tables'][]=[tables,...(eventTables?[eventTables]:[])];
 for(const candidate of [...eventVersions])if(candidate.event_types?.every(row=>row.duration_options_json===JSON.stringify([row.duration_minutes])))eventVersions.push({...candidate,event_types:candidate.event_types.map(row=>{const source={...row};delete source.duration_options_json;return source;})});
 // Migration 0054's empty link context is absent from retained source snapshots.
 // Try the prior shape only; the full custody hash below must prove the match.
 for(const candidate of [...eventVersions]){
  const defaults:Record<string,Record<string,unknown>>={event_types:{post_booking_redirect_json:null},event_questions:{private:0},bookings:{attribution_json:'{}',post_booking_redirect_url:null}};
  const historical={...candidate};let changed=false;
  for(const [table,columns]of Object.entries(defaults))if(candidate[table]?.every(row=>Object.entries(columns).every(([key,value])=>row[key]===value))){historical[table]=candidate[table].map(row=>{const source={...row};for(const key of Object.keys(columns))delete source[key];return source;});changed=true;}
  if(changed)eventVersions.push(historical);
 }
 // 0058 and 0060 add physical defaults to SELECT *; omit each only when
 // unchanged, and only accept the complete retained source hash below.
 for(const [table,column,defaultValue] of [['event_types','locations_json',null],['booking_occurrences','blocks_time',1],['event_types','guest_limit',0],['bookings','guest_limit',0],['event_types','approval_required',0],['event_types','approval_window_hours',24],['event_types','group_capacity',null]] as const){
  for(const candidate of [...eventVersions])if(candidate[table]?.length&&candidate[table].every(row=>row[column]===defaultValue))eventVersions.push({...candidate,[table]:candidate[table].map(row=>{const source={...row};delete source[column];return source;})});
 }
 for(const candidate of eventVersions){
  const historical=candidate.bookings?.some(row=>row.calendar_required===1)
   ? {...candidate,bookings:candidate.bookings.map(row=>{const source={...row};if(source.calendar_required===1)delete source.calendar_required;return source;})}:null;
  for(const version of [candidate,...(historical?[historical]:[])]){const value=json({tables:version});if(sha256(canonicalJson(value))===appliedHash)return value;}
 }
 return json({tables});
}
type Marker={kind:string;id:string;revision:string;valueHash:string|null};
const markersSql=`SELECT m.kind,m.id,m.revision,json_extract(p.record_json,'$.valueHash') AS valueHash FROM move_in_targets m LEFT JOIN ik_provenance p ON p.destination=? AND p.target_kind=m.kind AND p.target_id=m.id AND p.reversed=0 AND json_extract(p.record_json,'$.appliedRevision')=m.revision`;
function exact(table:string,where:string,id:string,rows:Row[]):D1Sql{
 assertCustodyColumns(table,rows);
 const columns=[...new Set(rows.flatMap(row=>Object.keys(row)))];if(columns.some(key=>!/^\w+$/u.test(key)))throw new Error('Invalid native column.');
 const predicates=columns.map(key=>`actual.${key} IS json_extract(wanted.value,'$.${key}')`);
 // Missing means the historical default, never an unguarded column. Keep the
 // predicate per row so mixed old and explicit snapshots have exact semantics.
 if(table==='bookings'){
  const index=columns.indexOf('calendar_required');if(index!==-1)predicates.splice(index,1);
  predicates.push(`actual.calendar_required IS CASE WHEN json_type(wanted.value,'$.calendar_required') IS NULL THEN 1 ELSE json_extract(wanted.value,'$.calendar_required') END`);
  if(!columns.includes('guest_limit'))predicates.push('actual.guest_limit IS 0');
  if(!columns.includes('attribution_json'))predicates.push("actual.attribution_json IS '{}'");
  if(!columns.includes('post_booking_redirect_url'))predicates.push('actual.post_booking_redirect_url IS NULL');
 }
 if(table==='event_types'){
  if(!columns.includes('confirmation_language'))predicates.push("actual.confirmation_language IS 'en'");
  if(!columns.includes('duration_options_json'))predicates.push("actual.duration_options_json IS json_array(actual.duration_minutes)");
  if(!columns.includes('booking_horizon_mode'))predicates.push("actual.booking_horizon_mode IS 'calendar_days'");
  for(const key of ['booking_start_date','booking_end_date','group_capacity'])if(!columns.includes(key))predicates.push(`actual.${key} IS NULL`);
  if(!columns.includes('post_booking_redirect_json'))predicates.push('actual.post_booking_redirect_json IS NULL');
  for(const [key,defaultValue] of [['guest_limit',0],['approval_required',0],['approval_window_hours',24]] as const)if(!columns.includes(key))predicates.push(`actual.${key} IS ${defaultValue}`);
  if(!columns.includes('locations_json'))predicates.push('actual.locations_json IS NULL');
 }
 if(table==='booking_occurrences'){
  const index=columns.indexOf('blocks_time');if(index!==-1)predicates.splice(index,1);
  predicates.push("actual.blocks_time IS CASE WHEN json_type(wanted.value,'$.blocks_time') IS NULL THEN 1 ELSE json_extract(wanted.value,'$.blocks_time') END");
 }
 if(table==='event_questions'&&!columns.includes('private'))predicates.push('actual.private IS 0');
 if(table==='booking_history'&&!columns.includes('message_json'))predicates.push('actual.message_json IS NULL');
 if(table==='host_profiles')for(const key of ['avatar_key','avatar_content_type','country'])if(!columns.includes(key))predicates.push(`actual.${key} IS NULL`);
 return {sql:`(SELECT count(*) FROM ${table} WHERE ${where})=? AND NOT EXISTS(SELECT 1 FROM json_each(?) wanted WHERE NOT EXISTS(SELECT 1 FROM ${table} actual WHERE ${conjunction(predicates)}))`,params:[id,rows.length,JSON.stringify(rows)]};
}
export const importTargets:D1TargetAdapter={
 async read(db,destination,kind,id){
  const marker=await db.prepare(`${markersSql} WHERE m.kind=? AND m.id=?`).bind(destination,kind,id).first<Marker>();
  if(!marker)return undefined;
  const tables:NativeValue['tables']={};for(const table of Object.keys(groups[kind]??{})){const {results}=await db.prepare(`SELECT * FROM ${table} WHERE ${scope(kind,table)} ORDER BY rowid`).bind(id).all<Row>();if(includeCustodyTable(table,results))tables[table]=sourceRows(table,results);}
  return {destination,targetKind:kind,targetId:id,value:snapshot(tables,marker.valueHash),revision:marker.revision};
 },
 matches(row,destination,kind,id){const parts=this.matchesParts!(row,destination,kind,id);return {sql:conjunction(parts.map(part=>part.sql)),params:parts.flatMap(part=>part.params??[])};},
 matchesParts(row,_destination,kind,id){
  const parts:D1Sql[]=[{sql:row?'EXISTS(SELECT 1 FROM move_in_targets WHERE kind=? AND id=? AND revision=?)':'NOT EXISTS(SELECT 1 FROM move_in_targets WHERE kind=? AND id=?)',params:row?[kind,id,row.revision]:[kind,id]}];
  for(const table of Object.keys(groups[kind]??{}))parts.push(exact(table,scope(kind,table),id,row?value(row).tables[table]??[]:[]));
  return parts;
 },
 write(row){
  const statements:D1Sql[]=[];
  for(const table of Object.keys(groups[row.targetKind]??{})){
   const records=value(row).tables[table]??[];if(!records.length)continue;
   assertCustodyColumns(table,records);
   // The store names the person itself when the booking has their event type; only one without it is written here.
   if(table==='booking_people'){statements.push(...records.map(record=>({sql:'INSERT OR IGNORE INTO booking_people(booking_id,host_id) VALUES(?,?)',params:[record.booking_id,record.host_id]})));continue;}
   const keys=Object.keys(records[0]);
   if(keys.some(key=>!/^\w+$/u.test(key))||records.some(record=>Object.keys(record).length!==keys.length||keys.some(key=>!(key in record))))throw new Error('Invalid native columns.');
   // A source entity can own hundreds of windows. Bound SQL expansion by
   // JSON byte chunks, retaining the kit's same atomic native row guards.
   statements.push(...insertJsonRows(table,keys,records));
  }
  if(row.targetKind==='booking'){
   const booking=value(row).tables.bookings[0],occurrence=value(row).tables.booking_occurrences[0];
   const person=plannedPerson(value(row).tables),free=timeFree(occurrence,person),here=person===null?{sql:'1',params:[]}:takesBookings(person);
   // Fail the complete atomic kit batch if another native confirmation won after preview, or its event type or person changed.
   statements.unshift({sql:`INSERT INTO move_in_guard(ok) SELECT CASE WHEN ${free.sql} AND ${here.sql} AND (? IS NULL OR EXISTS(SELECT 1 FROM event_types WHERE id=?) AND ${personOfEvent('?')} IS ?) THEN 1 ELSE 0 END`,params:[...free.params??[],...here.params??[],booking.event_type_id,booking.event_type_id,booking.event_type_id,person]});
   statements.push({sql:'DELETE FROM move_in_guard'});
  }
  const host=row.targetKind==='event'?value(row).tables.api_event_hosts?.[0]?.host_id:undefined;
  if(host){const here=takesBookings(String(host));statements.unshift({sql:`INSERT INTO move_in_guard(ok) SELECT CASE WHEN ${here.sql} THEN 1 ELSE 0 END`,params:here.params});statements.push({sql:'DELETE FROM move_in_guard'});}
  statements.push({sql:'INSERT INTO move_in_targets(kind,id,revision) VALUES(?,?,?)',params:[row.targetKind,row.targetId,row.revision]});return statements;
 },
 remove(_destination,kind,id){return [{sql:`DELETE FROM ${Object.keys(groups[kind])[0]} WHERE id=?`,params:[id]},{sql:'DELETE FROM move_in_targets WHERE kind=? AND id=?',params:[kind,id]}];},
 async list(db,destination){
  const markers=(await db.prepare(`${markersSql} ORDER BY m.kind,m.id`).bind(destination).all<Marker>()).results;
  const sets=new Map<string,Row[]>();
  for(const [kind,tables]of Object.entries(groups))for(const [table,key]of Object.entries(tables)){
   const where=key.includes(' IN ')?`${key} IN(SELECT id FROM move_in_targets WHERE kind='${kind}'))`:`${key} IN(SELECT id FROM move_in_targets WHERE kind='${kind}')`;
   sets.set(`${kind}:${table}`,sourceRows(table,(await db.prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY rowid`).all<Row>()).results));
  }
  return markers.map(marker=>{const tables:NativeValue['tables']={};for(const [table,key]of Object.entries(groups[marker.kind])){const rows=(sets.get(`${marker.kind}:${table}`)??[]).filter(row=>parentTables[table]?(sets.get(`${marker.kind}:${parentTables[table].table}`)??[]).some(parent=>parent.id===row[parentTables[table].foreign]&&parent[groups[marker.kind][parentTables[table].table]]===marker.id):row[key]===marker.id);if(includeCustodyTable(table,rows))tables[table]=rows;}return {destination,targetKind:marker.kind,targetId:marker.id,revision:marker.revision,value:snapshot(tables,marker.valueHash)};});
 },
 matchesCount(count){return {sql:'(SELECT count(*) FROM move_in_targets)=?',params:[count]};},
 // A native value is {tables}: a selector outside `tables` (an invitee inside a
 // retained source payload) can hold no native leaf, so field redaction reads
 // and rewrites no native row. Dial selects no native columns by path.
 async redaction(_db,_destination,fields){
  if(fields.some(field=>field.path[0]==='tables'))throw new Error('Native field redaction is not supported.');
  return {rows:[],holding:()=>[],matches:()=>[],write:()=>[]};
 },
 async preparePreservedUndo(db:D1Database,destination:string,effects:D1UndoEffect[]){
  const observations=[],dependencies:D1UndoDependency[]=[],guards:D1Sql[]=[];
  // Read together: one read for each record and table would end a request long before a large move is out.
  const held=new Map((await this.list(db,destination)).map(row=>[`${row.targetKind}:${row.targetId}`,row]));
  // A price, payment terms, a team or a workflow stands beside the event type and would leave with it. No move brings any in.
  const besides=`SELECT event_type_id AS id,'event_type_prices' AS source FROM event_type_prices UNION SELECT event_type_id,'event_type_payment_terms' FROM event_type_payment_terms UNION SELECT event_type_id,'team_event_types' FROM team_event_types UNION SELECT event_type_id,'workflow_rules' FROM workflow_rules WHERE removed_at IS NULL`;
  const set=(await db.prepare(`${besides} ORDER BY id,source`).all<{id:string;source:string}>()).results;
  guards.push({sql:`(SELECT json_group_array(id||source) FROM (${besides} ORDER BY id,source))=?`,params:[JSON.stringify(set.map(row=>row.id+row.source))]});
  for(const effect of effects){const {targetKind:kind,targetId:id}=effect.expected;const current=held.get(`${kind}:${id}`);
   // The parts hold the whole record in the same transaction. Without a guard of its own the kit would check it all once more, and 400 bookings pass D1's query limit.
   const parts=this.matchesParts!(current??null,destination,kind,id);observations.push({effectId:effect.provenance.id,current:current??null,entity:{table:Object.keys(groups[kind])[0],recordId:id},guard:parts[0]});guards.push(...parts);
   if(kind==='event'){
    const rows=(await db.prepare('SELECT id FROM bookings WHERE event_type_id=? ORDER BY id').bind(id).all<{id:string}>()).results;
    guards.push({sql:'(SELECT json_group_array(id) FROM (SELECT id FROM bookings WHERE event_type_id=? ORDER BY id))=?',params:[id,JSON.stringify(rows.map(r=>r.id))]});
    for(const booking of rows){const related=effects.find(e=>e.expected.targetKind==='booking'&&e.expected.targetId===booking.id);dependencies.push({requiredEffectId:effect.provenance.id,...(related?{dependentEffectId:related.provenance.id}:{}),cause:{table:'bookings',recordId:booking.id},evidence:json({reason:'Event has a booking.'})});}
    for(const {source} of set.filter(row=>row.id===id))dependencies.push({requiredEffectId:effect.provenance.id,cause:{table:source,recordId:id},evidence:json({reason:'Somebody set this for the event since.'})});
   }
   if(kind==='profile'){
    const rows=(await db.prepare('SELECT id FROM event_types ORDER BY id').all<{id:string}>()).results;guards.push({sql:'(SELECT json_group_array(id) FROM (SELECT id FROM event_types ORDER BY id))=?',params:[JSON.stringify(rows.map(r=>r.id))]});
    for(const event of rows){const related=effects.find(e=>e.expected.targetKind==='event'&&e.expected.targetId===event.id);dependencies.push({requiredEffectId:effect.provenance.id,...(related?{dependentEffectId:related.provenance.id}:{}),cause:{table:'event_types',recordId:event.id},evidence:json({reason:'Host has an event type.'})});}
    // An added person works beside this profile, with or without events of their own.
    const added='SELECT id FROM api_hosts WHERE handle IS NOT NULL AND removed_at IS NULL ORDER BY id';
    const people=(await db.prepare(added).all<{id:string}>()).results;guards.push({sql:`(SELECT json_group_array(id) FROM (${added}))=?`,params:[JSON.stringify(people.map(r=>r.id))]});
    for(const person of people)dependencies.push({requiredEffectId:effect.provenance.id,cause:{table:'api_hosts',recordId:person.id},evidence:json({reason:'Another person works in this Dial.'})});
   }
  }
  return {observations,dependencies,guards:guards.length?guards:[{sql:'(SELECT count(*) FROM move_in_targets)>=0'}]};
 },
};
