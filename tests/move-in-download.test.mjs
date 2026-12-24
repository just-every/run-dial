import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contract } from './contract.mjs';
import { download } from '../scripts/move-in/download.mjs';
import { runtime, saved } from './move-in/runtime.mjs';
import { schedulerImports, schedulerConnections, bookingsWithoutEmail } from './move-in/scheduler-journey.mjs';
contract('MIGRATE-004','scheduler captures and CSV or calendar templates preview losses, import silently, undo and fence erased or revoked replays',schedulerImports);
contract('MIGRATE-004','scheduler API connection uses native authority and refuses member captures and CSV previews without writes',schedulerConnections);
contract('MIGRATE-004','a booking whose client has no email address arrives with the others, and the report says that somebody has to tell them',bookingsWithoutEmail);
const fixture=new URL('./move-in/fixtures/edges/',import.meta.url);
contract('DATA-003','local GET-only downloader retains exact paged bytes and fails closed without disclosing credentials',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dial-download-'));const planted='synthetic-download-secret-EXAMPLE';let mode='ok',attempt=0;const calls=[];
 const server=createServer(async(req,res)=>{
  calls.push({method:req.method,url:req.url,hasCredential:req.headers.authorization===`Bearer ${planted}`});
  if(mode==='redirect'){res.writeHead(302,{location:'https://untrusted.example.test/'});res.end();return;}
  if(mode==='cycle'){res.setHeader('content-type','application/json');res.end(JSON.stringify({resource:{uri:'https://api.calendly.com/users/edges'},pagination:{next_page:'https://api.calendly.com/users/me'}}));return;}
  if(mode==='401'||mode==='403'||mode==='500'||mode==='429'){res.writeHead(Number(mode),{'Retry-After':'0'});res.end(planted);return;}
  if(mode==='retry'&&attempt++===0){res.writeHead(429,{'Retry-After':'0'});res.end();return;}
  let file;const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/users/me')file='user-1.json';
  else if(url.pathname==='/event_types')file=`event_types-${url.searchParams.get('page_token')==='empty'?2:url.searchParams.get('page_token')==='last'?3:1}.json`;
  else if(url.pathname==='/user_availability_schedules')file='schedules-1.json';
  else if(url.pathname==='/event_type_availability_schedules'){
   const all=JSON.parse(await readFile(new URL('event_availability-1.json',fixture),'utf8'));all.collection=all.collection.filter(e=>e.event_type===url.searchParams.get('event_type'));res.end(JSON.stringify(all));return;
  }else if(url.pathname==='/scheduled_events')file=`scheduled_events-${url.searchParams.get('page_token')==='empty'?2:url.searchParams.get('page_token')==='last'?3:1}.json`;
  else file=`invitees-${url.pathname.match(/edges-(\d+)/u)?.[1]}.json`;
  try{res.end(await readFile(new URL(file,fixture)));}catch{res.writeHead(404);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const local=`http://127.0.0.1:${server.address().port}`;
 const transport=async request=>{assert.equal(new URL(request.url).origin,'https://api.calendly.com');assert.equal(request.credentials,'omit');assert.equal(request.redirect,'manual');const original=new URL(request.url);const response=await fetch(new Request(local+original.pathname+original.search,{method:request.method,headers:request.headers,credentials:request.credentials,redirect:request.redirect}));return new Response(response.body,{status:response.status,headers:response.headers});};
 try{
  for(const variant of ['ok','retry']){mode=variant;const out=join(root,variant);const summary=await download({out,token:planted,transport,sleep:async()=>{},asOf:'2027-01-01T00:00:00.000Z'});assert.match(summary,/Upload this folder/);assert.ok(!summary.includes(planted));assert.equal((await stat(out)).mode&0o777,0o700);const manifest=JSON.parse(await readFile(join(out,'manifest.json'),'utf8'));assert.ok(manifest.files.some(f=>f.resource==='event_types'&&f.page===2));for(const item of manifest.files){const bytes=await readFile(join(out,item.name));assert.equal(bytes.length,item.size);assert.equal(createHash('sha256').update(bytes).digest('hex'),item.sha256);if(item.resource==='event_types')assert.deepEqual(bytes,await readFile(new URL(`event_types-${item.page}.json`,fixture)));}for(const name of await readdir(out)){assert.equal((await stat(join(out,name))).mode&0o777,0o600);assert.ok(!(await readFile(join(out,name),'utf8')).includes(planted));}assert.ok(calls.every(c=>c.method==='GET'&&c.hasCredential));await assert.rejects(()=>download({out,token:planted,transport}),/already exists/);}
  mode='ok';const firstStart=()=>new URL(calls.filter(c=>c.url.startsWith('/scheduled_events?')&&c.url.includes('min_start_time')).at(-1).url,local).searchParams.get('min_start_time');
  assert.equal(firstStart(),'2027-01-01T00:00:00.000Z');await download({out:join(root,'since'),token:planted,transport,sleep:async()=>{},asOf:'2027-01-01T00:00:00.000Z',since:'2026-11-01'});assert.equal(firstStart(),'2026-11-01T00:00:00.000Z');
  await assert.rejects(()=>download({out:join(root,'bad-since'),token:planted,transport,since:'last month'}),/--since as YYYY-MM-DD/);
  for(const variant of ['401','403','500','429','redirect','cycle']){mode=variant;const out=join(root,variant);await assert.rejects(()=>download({out,token:planted,transport,sleep:async()=>{}}),e=>!e.message.includes(planted));await assert.rejects(()=>stat(out),{code:'ENOENT'});}
  await assert.rejects(()=>download({out:join(root,'network'),token:planted,transport:async()=>{throw new Error(planted);}}),e=>!e.message.includes(planted)&&e.message.includes('retry later'));
 }finally{await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});}
});
/** Downloads the solo account after `change` altered its pages, and hands the saved files to a running Dial. */
async function capture(change,check){
 const root=await mkdtemp(join(tmpdir(),'dial-capture-')),out=join(root,'saved'),pages=new Map((await saved('solo')).map(file=>[file.name,JSON.parse(file.bytes)]));
 const all=resource=>[...pages].filter(([name])=>name.startsWith(resource+'-')).flatMap(([,page])=>page.collection);
 change(all);
 const transport=async request=>{
  const url=new URL(request.url);if(url.pathname==='/users/me')return Response.json(pages.get('user-1.json'));
  const uri=url.pathname.match(/^(\/scheduled_events\/[^/]+)\/invitees$/u)?.[1];
  const collection=uri?all('invitees').filter(i=>i.event===url.origin+uri):url.pathname==='/event_types'?all('event_types'):url.pathname==='/user_availability_schedules'?all('schedules'):url.pathname==='/event_type_availability_schedules'?all('event_availability').filter(a=>a.event_type===url.searchParams.get('event_type')):all('scheduled_events');
  return Response.json({collection,pagination:{next_page:null}});
 };
 const rt=await runtime();
 try{
  const summary=await download({out,token:'synthetic-download-secret-EXAMPLE',transport,asOf:'2027-01-01T00:00:00.000Z'});
  await check({rt,summary,files:await Promise.all((await readdir(out)).map(async name=>({name,bytes:await readFile(join(out,name))})))});
 }finally{await rt.close();await rm(root,{recursive:true,force:true});}
}
const answered=async(response,status=200)=>{assert.equal(response.status,status);return response.json();};
contract('DATA-003','a meeting passcode never leaves the download, does not stop it, and the preview says the link asks for it',async()=>{
 await capture(all=>{all('scheduled_events').find(event=>event.status==='active').location={type:'zoom',status:'pushed',join_url:'https://zoom.example.test/j/5550142?pwd=synthetic-passcode&from=mail',data:{id:'5550142',password:'synthetic-passcode'}};},async({rt,summary,files})=>{
  assert.match(summary,/1 bookings have an online meeting with a passcode/u);
  assert.ok(files.every(file=>!file.bytes.includes('synthetic-passcode')));
  assert.ok(files.some(file=>file.bytes.includes('https://zoom.example.test/j/5550142?from=mail')));
  assert.match(JSON.stringify((await answered(await rt.upload('preview',files))).report),/Its meeting has a passcode, which Dial does not save/u);
 });
});
contract('DATA-003','a lesson sold and paid in the source says so in the preview and stays on the booking',async()=>{
 await capture(all=>{
  const event=all('scheduled_events').filter(item=>item.status==='active'&&item.start_time>'2027-01-02'&&all('invitees').filter(i=>i.event===item.uri&&i.status==='active').length===1)[0];
  const paid=all('invitees').find(i=>i.event===event.uri&&i.status==='active');
  paid.payment={external_id:'ch_synthetic',provider:'stripe',amount:45,currency:'USD',terms:null,successful:true};
  all('event_types').find(type=>type.kind==='solo').is_paid=true;
 },async({rt,files})=>{
  const preview=await answered(await rt.upload('preview',files)),reasons=JSON.stringify(preview.report);
  assert.match(reasons,/Nobody is charged in Dial until a price is set/u);assert.match(reasons,/Already paid in the source: 45 USD through stripe, reference ch_synthetic/u);
  let applied=await answered(await rt.upload('apply',files,{fingerprint:preview.report.fingerprint,acknowledged:true}));
  for(let n=0;applied.job.state!=='completed'&&n<60;n++)applied=await answered(await rt.api(`/api/app/move-in/jobs/${applied.job.id}/resume`,{method:'POST'}));
  const booking=(await answered(await rt.api('/api/app/bookings'))).find(item=>item.answers.some(answer=>answer.label==='Paid before the move'));
  assert.equal(booking.answers.find(answer=>answer.label==='Paid before the move').value,'45 USD through stripe, reference ch_synthetic');
 });
});
