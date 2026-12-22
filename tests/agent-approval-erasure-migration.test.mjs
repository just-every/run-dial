import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';

const migrations = new URL('../migrations/core/', import.meta.url);
const sql = file => readFileSync(new URL(file, migrations), 'utf8');

test('legacy erased approval gets an empty readable decision and stays expired', () => {
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(sql('0101_agent_door.sql'));
  const insert = db.prepare('INSERT INTO agent_door_approvals(id,state,saved) VALUES(?,?,?)');
  const erased = {tool:'dial.clients.merge',summary:{items:['Client content removed by native person erasure']}};
  const ordinary = {tool:'dial.clients.merge',summary:{items:['Synthetic fixture']},result:{decision:{classes:[]}}};
  insert.run('legacy','expired',JSON.stringify(erased));
  insert.run('ordinary','expired',JSON.stringify(ordinary));
  insert.run('pending','pending',JSON.stringify(ordinary));

  db.exec(sql('0106_agent_approval_erasure.sql'));

  const read = db.prepare('SELECT state,saved,result FROM agent_door_approvals WHERE id=?');
  const legacy = read.get('legacy');
  assert.equal(legacy.state,'expired');
  assert.equal(legacy.result,null);
  assert.deepEqual(JSON.parse(legacy.saved),{...erased,result:{decision:null}});
  for(const id of ['ordinary','pending']) {
   const row = read.get(id);
   assert.equal(row.state,id==='ordinary'?'expired':'pending');
   assert.deepEqual(JSON.parse(row.saved),ordinary);
  }
 } finally {
  db.close();
 }
});

test('late approval delivery cannot restore an erased result or append an event', () => {
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(sql('0101_agent_door.sql'));
  db.exec(sql('0106_agent_approval_erasure.sql'));

  const refusal = JSON.stringify({outcome:'refused',code:'resource_erased',decision:null});
  const done = JSON.stringify({outcome:'done',result:'synthetic retained value',decision:null});
  const addCall = db.prepare("INSERT INTO agent_door_calls(agent,key,digest,decision_id,created_at,state,outcome) VALUES('agent',?,'digest',?,0,'pending',?)");
  addCall.run('erased','decision-1',refusal);
  addCall.run('live','decision-2',null);
  const complete = db.prepare("UPDATE agent_door_calls SET state='done',outcome=? WHERE key=?");
  assert.equal(complete.run(done,'erased').changes,0);
  assert.equal(complete.run(done,'live').changes,1);
  assert.equal(db.prepare("SELECT outcome FROM agent_door_calls WHERE key='erased'").get().outcome,refusal);

  const addApproval = db.prepare("INSERT INTO agent_door_approvals(id,state,saved) VALUES(?,'executed',?)");
  addApproval.run('erased',JSON.stringify({tool:'dial.clients.merge',tombstone:{erasure_id:'synthetic',at:'2026-12-12T00:00:00Z'}}));
  addApproval.run('live',JSON.stringify({tool:'dial.clients.merge'}));
  const append = db.prepare("INSERT INTO agent_door_events(id,uri,event) VALUES(?,?,'{}')");
  assert.equal(append.run('late','https://dial.test/agents/approvals/erased').changes,0);
  assert.equal(append.run('ordinary','https://dial.test/agents/approvals/live').changes,1);
 } finally {
  db.close();
 }
});

test('approvals opened before the credential was recorded stay open until their deadline, and withdrawals close newer ones', () => {
 const db = new DatabaseSync(':memory:');
 try {
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql') && name < '0108').sort()) db.exec(sql(file));
  const insert = db.prepare('INSERT INTO agent_door_approvals(id,state,saved) VALUES(?,?,?)');
  const saved = (expires, extra) => JSON.stringify({tool:'dial.profile.save',door:'mcp',key:'k',decision_id:'d',result:{},
   principal:{agent:{id:'agent'},consent:'consent'},expires_at:new Date(Date.now()+expires).toISOString(),...extra});
  insert.run('open','pending',saved(600000));
  insert.run('late','pending',saved(-600000));
  insert.run('native','pending',saved(600000,{principal:{source:'native',agent:{id:'agent'}}}));
  insert.run('running','executing',saved(600000));

  db.exec(sql('0108_agent_saved_authority.sql'));

  const read = id => { const row = db.prepare('SELECT state,saved FROM agent_door_approvals WHERE id=?').get(id); return {state:row.state,earlier:JSON.parse(row.saved).earlierDoor}; };
  assert.deepEqual(read('open'),{state:'pending',earlier:1});
  assert.deepEqual(read('late'),{state:'pending',earlier:undefined});
  assert.deepEqual(read('native'),{state:'pending',earlier:undefined});
  assert.equal(read('running').state,'uncertain');

  const credential = {issuer:'issuer',origin:'https://dial.test',installation:'install',business:'business',tokenId:'token',exp:9};
  insert.run('new','pending',saved(600000,{businessAuthority:credential}));
  insert.run('other','pending',saved(600000,{businessAuthority:{...credential,tokenId:'another'}}));
  db.exec("INSERT INTO agent_door_access_revocations(issuer,origin,business,installation_id,token_id,token_exp) VALUES('issuer','https://dial.test','business','install','token',9)");
  assert.equal(read('new').state,'refused');
  assert.equal(read('other').state,'pending');
 } finally {
  db.close();
 }
});
