import { randomUUID } from 'node:crypto';
import { createProtocol } from './protocol.mjs';
import { listedDoor } from './discovery.mjs';

// Visibility is an expectation, never a claim. Only the signed roster, native
// sessions and the application decide who can act. Keep one policy clock and
// audit stream, but a different agent, consent and person door for every actor.
export async function journeySponsors(c, sponsors, initializeAgent) {
 const roles = c.surface.verification?.journeyRoles;
 c.actor = () => c;
 if (!roles) {
  if (c.surface.journey.some(step => step.sponsor !== undefined)) throw new Error('Labelled journey steps require verification.journeyRoles and signed sponsors.');
  return;
 }
 const actors = new Map(), ids = new Set(), lastRoles = new Map();
 const declared = c.surface.verification.sponsors.filter(person => !person.negativeOnly);
 if (sponsors.length !== declared.length || ['label', 'email', 'sub', 'cookie'].some(key => sponsors[0]?.[key] !== c.person[key])) throw new Error('Missing signed journey sponsors.');
 for (const [index, person] of sponsors.entries()) {
  const expected = declared[index];
  if (person.label !== expected.label || expected.email && person.email !== expected.email ||
      !person.cookie || !person.sub || !person.email || sponsors.slice(0, index).some(prior =>
       prior.sub === person.sub || prior.cookie === person.cookie || prior.email === person.email)) throw new Error('Missing, swapped or reused journey sponsor session.');
  if (!Object.hasOwn(roles, person.label)) continue;
  const actor = index === 0 ? c : createProtocol({
   fetch: c.fetch, origin: c.origin, surface: c.surface, signer: c.signer, person,
   business: c.business, consent: randomUUID(), now: c.now, points: c.points,
   agentId: `rer-conformance-${randomUUID()}`, prove: c.prove, nativeStep: c.nativeStep,
  });
  actors.set(person.label, actor);
  actor.roles = roles[person.label];
  if (actor !== c) {
   if (initializeAgent) {
    try { await initializeAgent({ agentId: actor.agentId, person }); }
    catch { throw new Error('Native journey agent initialization failed.'); }
   }
   actor.calls = c.calls;
   actor.effectEvents = c.effectEvents ??= [];
   actor.witness = c.witness;
   actor.renewPolicy = c.renewPolicy;
   for (const key of ['revision', 'seq', 'document', 'adoptedPolicy', 'fixtureValues']) Object.defineProperty(actor, key, { get: () => c[key] });
   c.nativeAgents.add(actor.agentId);
   const list = await actor.mcp('tools/list');
   if (list.status !== 200 || list.result?.tools?.length !== 0) throw new Error(`Expected an authenticated empty listing under unset policy for ${person.label}.`);
  }
 }
 const inventory = await c.personJson('/agents/api/agents');
 for (const [label, actor] of actors) {
  const agent = inventory.agents?.find(item => item.id === actor.agentId);
  const id = agent?.sponsor?.id;
  if (agent?.revoked || typeof id !== 'string' || !id || ids.has(id)) throw new Error(`No distinct native sponsor binding for ${label}.`);
  ids.add(id);
  actor.sponsor.id = id;
  actor.principal = { agent: { id: actor.agentId, name: 'Agent door conformance', specialist: c.surface.specialist },
   clientId: 'rer-agent-conformance', consent: actor.consent, sponsor: id };
 }
 c.actors = actors;
 c.byAgent = new Map([...actors.values()].map(actor => [actor.agentId, actor]));
 c.actor = step => {
  const actor = actors.get(step.sponsor);
  if (!actor) throw new Error('Unknown journey sponsor.');
  return actor;
 };
 const union = new Map();
 c.listActor = async step => {
  const actor = c.actor(step), expected = step.discoveryRoles ?? actor.roles;
  const key = JSON.stringify(expected);
  if (lastRoles.get(actor) === key) return;
  await listedDoor(actor, expected, union, step.id);
  lastRoles.set(actor, key);
 };
 c.checkUnion = () => {
  const missing = c.surface.tools.filter(tool => !union.has(tool.name)).map(tool => tool.name);
  c.add('BASE-AGENT-002.1.union', !missing.length && union.size === c.surface.tools.length, `Unexpected tools or incomplete signed journey registry. Missing ${JSON.stringify(missing)}.`);
 };
}
