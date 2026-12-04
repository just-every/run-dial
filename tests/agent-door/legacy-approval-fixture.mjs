import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { schemaModel } from '../../scripts/archive/schema.mjs';
import { captures, operators, request, runtime, token } from '../archive/auth.mjs';
import { sqliteBinding } from '../archive/fixture.mjs';
import { heldPolicy } from '../../modules/agent-door/conformance/crypto.mjs';

export async function restoredApprovalFixture(root, row, audit) {
  const { db } = await schemaModel();
  try {
    const binding = sqliteBinding(db);
    const output = await build({ stdin: { contents: `export { createServices } from './src/core/app/services.ts'; export { dialAgentDoor } from './src/agent-door/index.server.ts';`, resolveDir: root, loader: 'ts' },
      bundle: true, write: false, platform: 'node', format: 'esm' });
    const { createServices, dialAgentDoor } = await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text + '\n//# sourceURL=dial-legacy-approval-fixture').toString('base64')}`);
    // Keep the released installation's synthetic native owner when rehearsing the upgrade.
    const sponsor = JSON.parse(row.saved).principal.person;
    db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,version,created_at) VALUES(?,?,?,'owner','active',1,?)")
      .run(sponsor.id, sponsor.email, sponsor.name, Date.now());
    db.prepare('INSERT INTO oa_bootstrap(singleton,claim_id,claimed_at) VALUES(1,?,?)').run(sponsor.id, Date.now());
    db.prepare("INSERT INTO operator_setup_identity(singleton_key,operator_id,created_at) VALUES('default',?,?)").run(sponsor.id, new Date().toISOString());
    const auth = await operators(binding);
    await auth.requestMagicLink(request('/api/auth/magic-links', {}), sponsor.email);
    const mail = (await captures(binding))[0].message;
    const owner = await auth.handle(request('/auth/confirm', { token: token(mail) }));
    assert.equal(owner.status, 303);
    const cookie = owner.headers.get('set-cookie').split(';')[0];
    const installed = dialAgentDoor({ DB: binding }, runtime, createServices(binding, runtime, {}));
    const policy = await installed.handle(new Request(`${runtime.APP_URL}/agents/api/policy`, { method: 'PUT',
      headers: { Host: new URL(runtime.APP_URL).host, Origin: runtime.APP_URL, 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ document: heldPolicy() }) }));
    assert.equal(policy.status, 200);
    const person = await auth.authenticate(request('/agents', undefined, cookie));
    assert.equal(person.id, sponsor.id);
    const control = await installed.door.invoke('dial.bookings.list', {}, { person: { id: person.id }, scopes: ['dial:read'],
      agent: { id: crypto.randomUUID(), name: 'Restore control' } });
    assert.equal(control.outcome, 'pending');
    db.prepare('INSERT INTO agent_door_approvals(id,state,saved,approvals,result,version) VALUES(?,?,?,?,?,?)')
      .run(row.id, row.state, row.saved, row.approvals, row.result, row.version);
    db.prepare('INSERT INTO agent_door_audit(id,at,agent,classes,row,evidence) VALUES(?,?,?,?,?,?)')
      .run(audit.id, audit.at, audit.agent, audit.classes, audit.row, audit.evidence);
    return { control: control.approval, fetch: (path, body) => installed.handle(request(path, body)),
      personRequest: (path, body) => installed.handle(request(path, body, cookie)), close: () => db.close() };
  } catch (error) { db.close(); throw error; }
}
