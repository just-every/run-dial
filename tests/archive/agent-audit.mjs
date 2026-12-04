import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { accessToken, autonomousPolicy, policyEnvelope, seconds, signJws } from '../../modules/agent-door/conformance/crypto.mjs';
import { createProtocol } from '../../modules/agent-door/conformance/protocol.mjs';
import { captures, operators, runtime, request, token } from './auth.mjs';

async function loadDoor() {
  const compiled = await build({ stdin: {
    contents: `export { createServices } from './src/core/app/services.ts'; export { dialAgentDoor } from './src/agent-door/index.server.ts';`,
    resolveDir: process.cwd(), loader: 'ts',
  }, bundle: true, write: false, platform: 'node', format: 'esm' });
  const { createServices, dialAgentDoor } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text + "\n//# sourceURL=dial-archive-agent-fixture\n").toString('base64')}`);
  return (binding, config = runtime) => dialAgentDoor({ DB: binding }, config, createServices(binding, config, {}));
}

// Produce audit facts through the installed native door and an owner's policy.
export async function agentUse(binding) {
  const installedDoor = await loadDoor();
  const auth = await operators(binding);
  await auth.requestMagicLink(request('/api/auth/magic-links', {}), 'owner@example.test');
  const mail = (await captures(binding)).find(row => row.message.to.includes('owner@example.test')).message;
  const signedIn = await auth.handle(request('/auth/confirm', { token: token(mail) }));
  assert.equal(signedIn.status, 303);
  const cookie = signedIn.headers.get('set-cookie').split(';')[0];
  const { door } = installedDoor(binding);
  const policy = await door.handle(new Request(runtime.APP_URL + '/agents/api/policy', {
    method: 'PUT', headers: { host: '127.0.0.1:8787', origin: runtime.APP_URL, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ document: autonomousPolicy() }),
  }));
  assert.equal(policy.status, 200, await policy.text());
  const who = { person: { id: 'owner' }, agent: { id: 'synthetic-dial-1', name: 'Scheduling coordinator', specialist: 'scheduling' }, scopes: ['dial:read'], clientId: 'synthetic-dial-2' };
  for (let index = 0; index < 16; index++) {
    const result = await door.invoke('dial.profile.get', {}, who);
    assert.equal(result.outcome, 'done', JSON.stringify(result));
  }
  return (await binding.prepare('SELECT * FROM agent_door_audit ORDER BY sequence').all()).results.map(row => ({ ...row }));
}

export async function pairArchiveBusiness(binding) {
  const installedDoor = await loadDoor();
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const issuer = 'https://archive-business.example.test', installationId = 'synthetic-archive-source', kid = 'archive-verifier';
  const origin = runtime.APP_URL;
  const config = { ...runtime, RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_APP_ORIGIN: origin, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: await crypto.subtle.exportKey('jwk', publicKey) }) };
  const person = { sub: 'synthetic-archive-business-owner', email: 'owner@example.test' };
  const context = { origin, person, signer: { privateKey, issuer, installationId, kid }, consent: crypto.randomUUID(), revision: 0, seq: 0,
    business: 'synthetic-archive-business', agentId: 'synthetic-archive-agent', surface: { tools: [{ scope: 'dial:read' }] } };
  const iat = seconds(), teamMember = 'synthetic-archive-business-member';
  const settings = await signJws(privateKey, kid, 'rer-business-settings+jwt', {
    v: 1, iss: issuer, aud: origin, sub: installationId, business: context.business, owner_id: person.sub, email: person.email,
    jti: crypto.randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null,
    team: [{ id: teamMember, email: 'business-member@example.test', name: 'Archive Business member', role: 'member', invite: 1 }],
  });
  const source = installedDoor(binding, config);
  const post = (path, body) => source.handle(new Request(origin + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  assert.equal((await post('/api/rer/business-settings', { settings })).status, 200);
  const { policy } = await policyEnvelope(context, autonomousPolicy());
  assert.equal((await post('/api/rer/agent-policy', { policy })).status, 200);
  assert.equal((await binding.prepare('SELECT owner_id FROM bs_settings').first()).owner_id, person.sub);
  assert.deepEqual({ ...await binding.prepare('SELECT operator_id, state FROM bs_team WHERE business_id=?').bind(teamMember).first() }, { operator_id: null, state: 'conflict' });

  async function list(door) {
    const protocol = createProtocol({ ...context, fetch: (url, init) => door.handle(new Request(url, init)), adoptedPolicy: null });
    return protocol.mcp('tools/list', {}, { token: await accessToken(context) });
  }
  const admitted = await list(source);
  assert.equal(admitted.status, 200);
  assert.ok(admitted.result?.tools.some(tool => tool.name === 'dial.profile.get'), 'the source admits the Business owner’s scoped grant');
  return async function assertDestination(target) {
    const refused = await list(installedDoor(target, config));
    assert.equal(refused.status, 401, 'the restored native owner does not inherit the source Business grant');
    assert.match(refused.headers.get('www-authenticate') ?? '', /resource_metadata=/);
    assert.equal(refused.result, undefined);
  };
}
