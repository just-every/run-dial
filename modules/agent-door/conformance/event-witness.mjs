import { accessToken } from './crypto.mjs';
import { errorCode } from './protocol.mjs';

/** Every event after `after`, oldest first. A call does bounded work, so its page can be short or
 * empty while the cursor moves on: read on until a call returns no events and the same cursor. */
export async function readEvents(c, { after, ...options } = {}) {
 const events = [], seen = new Set(after ? [after] : []);
 for (let page = 0; page < 1000; page++) {
  const answer = await c.tool(`${c.surface.seed}.events.list`, { limit: 200, ...(after ? { after } : {}) }, options);
  const content = answer.result?.structuredContent;
  if (answer.status !== 200 || answer.result?.isError || !Array.isArray(content?.events) || !(content.cursor === null || typeof content.cursor === 'string')) throw new Error('events.list did not return {events,cursor}.');
  for (const event of content.events) {
   if (typeof event?.id !== 'string' || !event.id || seen.has(event.id)) throw new Error('events.list returned a repeated or missing event ID.');
   seen.add(event.id); events.push(event);
  }
  const cursor = content.cursor ?? undefined;
  if (cursor === after) {
   if (content.events.length) throw new Error('events.list returned events without advancing its cursor.');
   return { events, cursor };
  }
  after = cursor;
  if (after === undefined) throw new Error('events.list dropped its cursor.');
 }
 throw new Error('events.list pagination exceeded 1000 pages.');
}

async function observedEvents(c, resourceScope, after) {
 const token = await accessToken(c, { scope: ['events:read', resourceScope].filter(Boolean).join(' ') });
 return readEvents(c, { after, token });
}

/** The native writer and the scoped Business observer both use the audited MCP door. */
export async function beginEventWitness(c, step) {
 const { resourceScope, type } = step.eventWitness;
 const before = await observedEvents(c, resourceScope);
 const previous = new Set(before.events.map(event => event.id));
 (c.effectEvents ??= []).push(...before.events);
 return async phase => {
  const name = `${c.surface.seed}.events.list`;
  const refused = await c.tool(name, { limit: 200 }, { client: step.client });
  c.add(`BASE-AGENT-004.4.event-witness.${phase}.${step.id}`, refused.status === 403 && errorCode(refused) === 'insufficient_scope'
   && refused.result === undefined && (refused.headers.get('www-authenticate') ?? '').includes('scope="events:read"'),
   'The writing client must receive the events:read scope challenge with no result.');
  const { events } = await observedEvents(c, resourceScope, before.cursor);
  const writer = c.clients.get(step.client);
  c.add(`BASE-AGENT-010.1.event-witness.${phase}.${step.id}`, events.some(event => !previous.has(event.id) && event.type === type
   && typeof event.uri === 'string' && event.uri.length > 0 && Number.isFinite(Date.parse(event.at))
   && event.actor?.kind === 'agent' && event.actor.agent?.id === writer.agent.id && event.actor.for?.id === c.sponsor.id),
   `The observer must see a new ${type} event attributed to the writing client and its sponsor.`);
  c.effectEvents.push(...events);
 };
}
