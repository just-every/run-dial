import { offers } from '../capabilities.mjs';
import { isDeepStrictEqual } from 'node:util';
import { accessToken } from './crypto.mjs';
import { narrowingContract } from './narrowing.mjs';
import { validateAgentSurface, validDiscoveryRoles } from './surface.mjs';
import { scopedSurface } from './subset.mjs';
import { VERSION } from './protocol.mjs';

async function protocolCompatibility(c) {
 const token = await accessToken(c);
 const raw = async (method, credential, version, headers = {}, bodyVersion = version ?? '2025-06-18') => {
  const response = await c.request('/mcp', { method: 'POST', headers: {
   Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', Origin: c.origin,
   ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
   ...(version ? { 'MCP-Protocol-Version': version } : {}), ...headers,
  }, body: JSON.stringify({ jsonrpc: '2.0', id: 9001, method, params: method === 'initialize' ? { protocolVersion: bodyVersion, capabilities: {}, clientInfo: { name: 'rer-agent-conformance', version: '1' } } : {} }) });
  return { status: response.status, headers: response.headers, body: await response.json() };
 };
 for (const method of ['initialize', 'server/discover', 'tools/list', 'tools/call']) {
  for (const credential of [null, 'synthetic-invalid-token']) {
   for (const version of [null, '2025-06-18', VERSION, '2099-01-01']) {
    const answer = await raw(method, credential, version, { 'Mcp-Method': 'synthetic/mismatch' });
    c.add(`BASE-AGENT-004.1.auth-first.${method}.${credential ? 'invalid' : 'missing'}.${version ?? 'no-header'}`, answer.status === 401 && answer.headers.get('www-authenticate') === `Bearer resource_metadata="${c.origin}/.well-known/oauth-protected-resource/mcp"` && answer.body.error?.code === -32001, 'Missing or invalid credentials must get the resource-metadata challenge before version or method-header validation.');
   }
  }
 }
 for (const version of ['2025-06-18', '2025-11-25', VERSION]) {
  // Exercise each body-only initialize without requiring modern transport metadata.
  const initialized = await raw('initialize', token, null, {}, version);
  c.add(`BASE-AGENT-001.2.body-version.${version}`, initialized.status === 200 && initialized.body.result?.protocolVersion === version, 'Authenticated initialize must negotiate a supported body version without a version header.');
 }
 const listed = await raw('tools/list', token, null), explicit = await raw('tools/list', token, '2025-06-18');
 c.add('BASE-AGENT-001.2.no-version-header', listed.status === 200 && explicit.status === 200 && isDeepStrictEqual(listed.body.result, explicit.body.result), 'A stateless request without a version header must use the oldest supported version.');
 const unsupported = await raw('initialize', token, '2099-01-01');
 const data = unsupported.body.error?.data;
 c.add('BASE-AGENT-001.3.explanation', unsupported.status === 400 && unsupported.body.error?.code === -32022 && data?.requested === '2099-01-01' && [VERSION, '2025-11-25', '2025-06-18'].every(version => data?.supported?.includes(version) && data?.message?.includes(version)), 'An unsupported version must name the supported versions in a plain-language error.');
}

export async function discoverDoor(c) {
 await protocolCompatibility(c);
 const discover = await c.mcp('server/discover');
 c.add('BASE-AGENT-001.1', discover.status === 200 && discover.result && Array.isArray(discover.result.supportedVersions) && discover.result.supportedVersions.includes(VERSION) && discover.result.supportedVersions.includes('2025-11-25') && discover.result.capabilities && discover.result._meta?.['io.modelcontextprotocol/serverInfo'] && typeof discover.result.instructions === 'string', 'server/discover must identify versions, capabilities, serverInfo and instructions.');
 const limits = discover.result?._meta?.['com.runeditrun/limits'];
 c.add('BASE-AGENT-001.6.limits', Number.isSafeInteger(limits?.requestsPerMinute) && limits.requestsPerMinute > 0 && Number.isSafeInteger(limits?.maxBodyBytes) && limits.maxBodyBytes > 0 && discover.result.instructions.includes(c.surface.specialist), 'Discovery must name the specialist and the capacity limits in force.');
 const foreign = await c.mcp('server/discover', {}, { headers: { Origin: 'https://foreign.invalid' } });
 c.add('BASE-AGENT-001.5.origin', foreign.status === 403, `Foreign Origin returned ${foreign.status}.`);
 const mismatch = await c.mcp('server/discover', {}, { headers: { 'Mcp-Method': 'tools/list' } });
 c.add('BASE-AGENT-001.5.method', mismatch.status === 400 && mismatch.message?.error?.code === -32020, 'A header/body method mismatch must return HeaderMismatch.');
 const unsupported = await c.mcp('server/discover', {}, { version: '2099-01-01' });
 c.add('BASE-AGENT-001.3', unsupported.status === 400 && unsupported.message?.error?.code === -32022 && unsupported.message.error.data?.supported?.includes(VERSION), 'An unsupported version must return UnsupportedProtocolVersion.');
 const metadata = await c.request('/.well-known/oauth-protected-resource/mcp');
 let oauth; try { oauth = await metadata.json(); } catch {}
 c.resourceScopes = Array.isArray(oauth?.scopes_supported) ? oauth.scopes_supported.filter(scope => typeof scope === 'string') : [];
 c.add('BASE-AGENT-004.1.metadata', metadata.ok && oauth?.resource === `${c.origin}/mcp` && oauth.authorization_servers?.includes(c.signer.issuer) && c.surface.tools.every(tool => oauth.scopes_supported?.includes(tool.scope)), 'Resource metadata must identify the canonical MCP resource, trusted issuer and all declared scopes.');
 const oversize = await c.request('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${await accessToken(c)}`, Origin: c.origin, 'Content-Type': 'application/json', 'MCP-Protocol-Version': VERSION, 'Mcp-Method': 'tools/call', 'Mcp-Name': c.surface.witness.tool }, body: JSON.stringify({ jsonrpc: '2.0', id: 9999, method: 'tools/call', params: { name: c.surface.witness.tool, arguments: { oversized: 'x'.repeat(limits?.maxBodyBytes + 1 || 2 * 1024 * 1024) } } }) });
 c.add('BASE-AGENT-001.6', oversize.status === 413, `Oversized body returned ${oversize.status}.`);
 await oversize.body?.cancel();
}

const sameValues = (actual, expected) => Array.isArray(actual) && actual.every(item => typeof item === 'string') &&
 isDeepStrictEqual([...actual].sort(), [...expected].sort());

function checkListing(declarations, first, second, add) {
 const tools = Array.isArray(first?.tools) ? first.tools : [];
 const expected = new Set(declarations.map(tool => tool.name));
 const listed = new Map(), duplicates = [];
 for (const tool of tools) {
  const name = typeof tool?.name === 'string' ? tool.name : '<invalid name>';
  if (listed.has(name)) duplicates.push(name);
  else listed.set(name, tool);
 }
 const missing = [...expected].filter(name => !listed.has(name));
 const extra = [...listed.keys()].filter(name => !expected.has(name));
 const matches = Array.isArray(first?.tools) && !duplicates.length && isDeepStrictEqual([...listed.keys()], [...expected].sort());
 add('BASE-AGENT-002.1.registry', matches, !Array.isArray(first?.tools) ? 'tools/list did not return a tools array.' :
  `Expected sorted tools/list. Missing ${JSON.stringify(missing)}, unexpected ${JSON.stringify(extra)}, duplicate ${JSON.stringify(duplicates)}.`);
 add('BASE-AGENT-001.4', isDeepStrictEqual(first, second) && Number.isFinite(first?.ttlMs) && first.ttlMs >= 0 && first.cacheScope === 'private', 'Repeated tools/list results must have deterministic order, ttlMs and private cache scope.');
 for (const declared of declarations) {
  const tool = listed.get(declared.name);
  if (declared.description !== undefined) add(`BASE-AGENT-002.1.description.${declared.name}`, tool?.description === declared.description, `${declared.name} description differs from the Agent surface.`);
  if (declared.proof) add(`BASE-AGENT-004.proof.${declared.name}.declaration`, tool?._meta?.['com.runeditrun/proof'] === declared.proof && tool?._meta?.['com.runeditrun/proof-kind'] === declared.proofKind, `${declared.name} must expose its native proof requirement.`);
  if (declared.widens === false) {
   const { idempotency_key: _key, expected_revision: _revision, ...properties } = tool?.inputSchema?.properties ?? {};
   const schema = { ...tool?.inputSchema, properties, required: Array.isArray(tool?.inputSchema?.required) && tool.inputSchema.required.filter(key => !['idempotency_key', 'expected_revision'].includes(key)) };
   add(`BASE-AGENT-005.narrowing.${declared.name}.schema`, narrowingContract({ ...declared, inputSchema: schema }) && tool?._meta?.['com.runeditrun/widens'] === false && isDeepStrictEqual(tool?._meta?.['com.runeditrun/narrowing'], declared.narrowing) && isDeepStrictEqual(schema, declared.inputSchema), `${declared.name} narrowing check requires the runtime's exact closed target-only schema and effect.`);
  }
  if (declared.authority === 'none') add(`BASE-AGENT-005.no-subject.schema.${declared.name}`, tool?._meta?.['com.runeditrun/authority'] === 'none' && isDeepStrictEqual(tool?._meta?.['com.runeditrun/effect'], declared.effect) && isDeepStrictEqual(Object.fromEntries(Object.entries(tool?.inputSchema?.properties ?? {}).filter(([key]) => !['idempotency_key', 'expected_revision'].includes(key))), declared.inputSchema.properties), 'No-subject declarations must match the actual runtime schema and record effect.');
  add(`BASE-AGENT-002.2.schema.${declared.name}`, tool?.inputSchema?.type === 'object' && tool.outputSchema != null, `${declared.name} must carry input and output schemas.`);
  add(`BASE-AGENT-002.3.${declared.name}`, tool?.annotations?.readOnlyHint === declared.readOnly && tool?.annotations?.destructiveHint === declared.classes.includes('destructive') && tool?.annotations?.openWorldHint === declared.classes.includes('external'), `${declared.name} annotations differ from its declared behavior.`);
  add(`BASE-AGENT-006.1.${declared.name}`, sameValues(tool?._meta?.['com.runeditrun/classes'], declared.classes) && tool?._meta?.['com.runeditrun/scope'] === declared.scope && sameValues(tool?._meta?.['com.runeditrun/clauses'], declared.clauses), `${declared.name} classes, scope or clauses differ from the Agent surface.`);
 }
 return listed;
}

/** Discovery-only proof. Each RPC is already bound to one session by the seed's
 * test harness. Roles describe expected visibility and never enter a request. */
export async function checkToolDiscovery(surface, sessions) {
 const validation = validateAgentSurface(surface);
 if (!validation.ok) return validation;
 const points = [];
 const add = (id, ok, detail) => points.push({ id, ok, ...(!ok ? { detail } : {}) });
 const { tools } = scopedSurface(surface);
 const declared = new Set(tools.map(tool => tool.name));
 const union = new Map(), labels = new Set(), clients = new Set();
 if (!Array.isArray(sessions) || sessions.length < 2) {
  add('BASE-AGENT-002.1.sessions', false, 'Supply at least two separately authorized discovery sessions.');
  return { ok: false, points };
 }
 for (const [i, session] of sessions.entries()) {
  const { label, roles, rpc } = session ?? {};
  if (typeof label !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(label) || labels.has(label) ||
      typeof rpc !== 'function' || clients.has(rpc) || !validDiscoveryRoles(roles, surface.discovery?.roles)) {
   add(`BASE-AGENT-002.1.sessions.${i}`, false, 'Each session requires a unique label, distinct RPC and unique roles from discovery.roles.');
   continue;
  }
  labels.add(label);
  clients.add(rpc);
  const record = (id, ok, detail) => add(`${id}.session.${label}`, ok, `${label}: ${detail}`);
  const expected = tools.filter(tool => tool.visibleTo.some(role => roles.includes(role)));
  let first, second;
  try {
   first = await rpc('tools/list', {});
   second = await rpc('tools/list', {});
  } catch {
   record('BASE-AGENT-002.1.registry', false, 'Could not list tools through this session.');
   continue;
  }
  const listed = checkListing(expected, first, second, record);
  mergeListing(listed, union, record);
 }
 const missing = [...declared].filter(name => !union.has(name));
 const extra = [...union.keys()].filter(name => !declared.has(name));
 add('BASE-AGENT-002.1.union', !missing.length && !extra.length, `Discovery union missing ${JSON.stringify(missing)}, unexpected ${JSON.stringify(extra)}.`);
 return { ok: points.every(point => point.ok), points };
}

function mergeListing(listed, union, add) {
 for (const [name, tool] of listed) {
  if (union.has(name)) add(`BASE-AGENT-002.1.shared.${name}`, isDeepStrictEqual(tool, union.get(name)), `${name} metadata differs across sessions.`);
  else union.set(name, tool);
 }
}

export async function listedDoor(c, roles, union, step) {
 const add = roles ? (id, ok, detail) => c.add(`${id}.session.${c.person.label}.${step}`, ok, detail) : c.add;
 const declarations = roles ? c.surface.tools.filter(tool => tool.visibleTo.some(role => roles.includes(role))) : c.surface.tools;
 const first = await c.mcp('tools/list'), second = await c.mcp('tools/list');
 c.listed = checkListing(declarations, first.result, second.result, add);
 if (union) mergeListing(c.listed, union, add);
 const names = [...c.listed.keys()];
 for (const version of [VERSION, '2025-11-25', '2025-06-18']) {
  const initialized = await c.mcp('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'rer-agent-conformance', version: '1' } }, { version });
  const listed = await c.mcp('tools/list', {}, { version });
  c.add(`BASE-AGENT-001.2.${version}`, !initialized.headers.has('mcp-session-id') && initialized.result?.protocolVersion === version && isDeepStrictEqual(listed.result?.tools?.map(tool => tool.name), names), `${version} must negotiate and expose the same tools.`);
 }
 const march = await c.mcp('initialize', { protocolVersion: '2025-03-26', capabilities: {} }, { version: '2025-03-26' });
 c.add('BASE-AGENT-001.3.2025-03-26', march.status === 400 && march.message?.error?.code === -32022 && march.message.error.message === 'UnsupportedProtocolVersion', 'March 2025 batching is not implemented; refuse its negotiation explicitly.');
 const templates = await c.mcp('resources/templates/list');
 c.add('BASE-AGENT-003.1', isDeepStrictEqual((templates.result?.resourceTemplates ?? []).map(item => item.uriTemplate).sort(), [...c.surface.resources].sort()), 'resources/templates/list must match the Agent surface.');
 const prompts = await c.mcp('prompts/list');
 c.add('BASE-AGENT-013.5.prompts', Array.isArray(prompts.result?.prompts), 'prompts/list must list the declared specialist prompts.');
 if (c.surface.capabilities !== undefined && offers(c.surface.capabilities, 'prompts')) c.add('BASE-AGENT-subset.prompts.offered', prompts.result?.prompts?.length > 0, 'Declared prompts must offer a specialist prompt.');
 if (prompts.result?.prompts?.length) {
  const prompt = await c.mcp('prompts/get', { name: prompts.result.prompts[0].name });
  c.add('BASE-AGENT-001.1.prompts', Array.isArray(prompt.result?.messages) && prompt.result.messages.length > 0, 'A specialist prompt must be retrievable with Mcp-Name.');
 }

}
