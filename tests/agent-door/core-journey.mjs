import {bookingJourney} from './booking-journey.mjs';
import assert from 'node:assert/strict';
import documentationJourney from './documentation-journey.mjs';
export { documentationJourney };
import {randomUUID} from 'node:crypto';
import {profile,mergeAudits} from './native-owner.mjs';
import {errorCode as code} from '../../modules/agent-door/conformance/protocol.mjs';
let heldMerge;
export async function afterStep({step,args,result,phase}) {
 if(step.tool==='dial.events.list') {
  assert.ok(Array.isArray(result.events));
  assert.ok(result.events.length<=step.args.limit);
  assert.ok(result.cursor===null||typeof result.cursor==='string');
 }
 if(step.tool!=='dial.clients.merge'||result?.merged!==true)return;
 const audits=await mergeAudits(),audit=audits.at(-1);
 assert.equal(audit?.actor_type,'agent','native merge audit must not turn agent preparation into a person action');
 const attribution=JSON.parse(audit.reason);
 assert.ok(audit.actor_id&&attribution.sponsor&&attribution.preparedBy.includes(' for '));
 assert.notEqual(audit.actor_id,attribution.sponsor);
 assert.equal(attribution.approvers.length,phase==='held'?1:0,'only a real held-policy decision supplies an approver');
 if(phase==='held')heldMerge=args;
}
export default async function coreJourney({request,origin,cookie,tool,database}) {
 await documentationJourney();
 const headers={Origin:origin,Cookie:cookie,'Content-Type':'application/json'};
 // Dial declares events. Native policy adoption supplies the retained fact.
 const events=async args=>{const response=await tool('dial.events.list',args);assert.notEqual(response.result?.isError,true);return response.result.structuredContent;};
 const firstPage=await events({limit:1});
 assert.equal(firstPage.events.length,1,'native policy adoption supplies a visible retained fact');
 assert.equal(firstPage.events[0].type,'policy.adopted');
 assert.equal(firstPage.cursor,firstPage.events[0].id);
 const replayPage=await events({limit:1});assert.deepEqual(replayPage,firstPage,'the same cursor position returns the same retained event');
 const nextPage=await events({after:firstPage.cursor,limit:1});
 assert.ok(nextPage.events.every(event=>event.id!==firstPage.cursor),'after advances past the retained event');
 for(const limit of [0,201])assert.equal(code(await tool('dial.events.list',{limit})),'invalid_arguments');
 const witness=async()=>{const r=await request(origin+'/api/app/profile',{headers});assert.equal(r.status,200);return r.json();};
 const before=await witness(),key=randomUUID(),args={...profile,idempotency_key:key};
 const first=await tool('dial.profile.save',args),after=await witness();assert.notEqual(first.result?.isError,true);
 const replay=await tool('dial.profile.save',args);assert.deepEqual(replay.result?.structuredContent,first.result?.structuredContent);assert.deepEqual(await witness(),after);
 const conflict=await tool('dial.profile.save',{...args,title:'Conflicting replay'});assert.equal(code(conflict),'idempotency_conflict');assert.deepEqual(await witness(),after);
 const stale=await tool('dial.profile.save',{...profile,idempotency_key:randomUUID(),expected_revision:randomUUID()});assert.equal(code(stale),'revision_conflict');assert.deepEqual(await witness(),after);
 const pause=async paused=>{const r=await request(origin+'/agents/api/pause',{method:'POST',headers,body:JSON.stringify({paused})});assert.equal(r.status,200);};
 await pause(true);
 try{const refused=await tool('dial.profile.save',{...profile,title:'Paused change',idempotency_key:randomUUID()});assert.equal(code(refused),'agents_paused');assert.deepEqual(await witness(),after);}finally{await pause(false);}
 assert.equal(before.id,after.id,'native singleton identity survives writes and replay');
 await bookingJourney({request,origin,cookie,tool});
 // Exercise the existing native erasure lifecycle after approvals and retained reads.
 assert.ok(heldMerge,'the held journey must have executed a client merge');
 const subject=heldMerge.target;
 const approvalPath='/agents/api/approvals';
 const get=path=>request(origin+path,{headers});
 const approvals=await get(approvalPath);assert.equal(approvals.status,200);
 const db=await database('DB');
 const mergeId=await db.prepare("SELECT id FROM agent_door_approvals WHERE json_extract(saved,'$.key')=?").bind(heldMerge.idempotency_key).first('id');
 const original=(await approvals.json()).approvals.find(approval=>approval.id===mergeId);
 assert.equal(original?.state,'executed');
 assert.equal(original.tool,'dial.clients.merge');
 // Once decided, the record no longer shows whom it was about. Erasure must still find it.
 assert.ok(!JSON.stringify(original).includes(subject));
 const choice={revision:original.revision,summary_sha256:original.summary_sha256};
 const path=`${approvalPath}/${original.id}`;
 const call=()=>db.prepare('SELECT outcome FROM agent_door_calls WHERE decision_id=?').bind(original.decision_id).first('outcome');
 const linkedEvents=()=>db.prepare('SELECT event FROM agent_door_events WHERE uri=? ORDER BY id').bind(`${origin}/agents/approvals/${original.id}`).all();
 const marks=()=>db.prepare('SELECT approvals FROM agent_door_approvals WHERE id=?').bind(original.id).first('approvals');
 const originalMarks=JSON.parse(await marks());
 assert.ok(originalMarks.length>0);
 assert.ok(await call(),'the held decision has a retained call before erasure');
 assert.ok((await linkedEvents()).results.length>0,'the held decision has retained events before erasure');
 const preview=await request(origin+'/api/app/privacy/preview',{method:'POST',headers,body:JSON.stringify({email:subject})});assert.equal(preview.status,200);
 const proof=await preview.json();
 const erased=await request(origin+'/api/app/privacy/erase',{method:'POST',headers,body:JSON.stringify({email:subject,confirmation:proof.confirmation,expiresAt:proof.expiresAt})});assert.equal(erased.status,200);
 const receipt=await erased.json();assert.equal(receipt.localComplete,true);
 const direct=await get(path);assert.equal(direct.status,200);
 const {approval}=await direct.json();
 assert.deepEqual(approval,{
  id:original.id,decision_id:'',revision:null,state:'executed',code:'subject_erased',summary:{},summary_sha256:'',
  tool:original.tool,classes:[],approvers:[],approvals:[],expires_at:original.expires_at,
  prepared_by:{agent:{id:'',name:''},for:{id:'',name:''},label:''},rules:[],
 });
 for(const action of ['approve','reject']){
  const response=await request(`${origin}${path}/${action}`,{method:'POST',headers,body:JSON.stringify(choice)});
  assert.equal(response.status,409);assert.deepEqual(await response.json(),{code:'subject_erased'});
 }
 const beforeReplay=await mergeAudits();
 const erasedReplay=await tool('dial.clients.merge',heldMerge);
 assert.equal(code(erasedReplay),'resource_erased');
 assert.equal(erasedReplay.result?.structuredContent,undefined);
 assert.ok(!JSON.stringify(erasedReplay.message).includes(subject));
 assert.ok(!JSON.stringify(erasedReplay.message).includes(heldMerge.source));
 assert.deepEqual(await mergeAudits(),beforeReplay,'repeat delivery and replay must add no native merge');
 assert.deepEqual(JSON.parse(await call()),{outcome:'refused',code:'resource_erased',decision:null});
 assert.deepEqual((await linkedEvents()).results,[],'linked approval events must remain absent after replay');
 assert.deepEqual(JSON.parse(await marks()),originalMarks.map(({person})=>({person})),
  'only unrelated approver IDs survive as private audit evidence');
 const clients=await tool('dial.clients.list',{});assert.ok(clients.result?.structuredContent);
 assert.ok(!JSON.stringify(clients.result.structuredContent).includes(subject));
}
