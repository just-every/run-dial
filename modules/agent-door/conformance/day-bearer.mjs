import { accessToken, autonomousPolicy, renewalEnvelope, seconds } from './crypto.mjs';
import { errorCode } from './protocol.mjs';

// The suite runs as plain JavaScript, so these repeat the door's own values in bearer-lifetime.ts. It cannot read the door's
// adoption time: it allows the two clocks CLOCK_OFFSET seconds apart and keeps CLOCK_MARGIN seconds clear of the rule's edge.
export const SHORT_BEARER_SECONDS = 900;
const IAT_SKEW_SECONDS = 30, CLOCK_OFFSET = 2, CLOCK_MARGIN = 3;

/** The longest bearer the door says it admits, or undefined when it says nothing beyond its short default. */
export async function advertisedLifetime(c) {
 const metadata = await (await c.request('/.well-known/oauth-protected-resource')).json().catch(() => ({}));
 const advertised = metadata.bearer_max_lifetime_seconds;
 return Number.isInteger(advertised) && advertised > SHORT_BEARER_SECONDS ? advertised : undefined;
}

/** A long bearer issued clear of an adoption the runner saw in `adoptedSecond`. It waits until the door can no longer call that issue
 * time ahead of its own clock, so only its lifetime or a newer policy can refuse it. */
export async function longBearer(c, lifetime, adoptedSecond, overrides = {}) {
 const iat = adoptedSecond + IAT_SKEW_SECONDS + CLOCK_MARGIN;
 for (let waited = 0; seconds(c.now) < adoptedSecond + CLOCK_MARGIN + CLOCK_OFFSET; waited += 100) {
  if (waited > 60000) throw new Error('The conformance clock did not advance; a day-long bearer cannot be ordered against a policy.');
  await new Promise(resolve => setTimeout(resolve, 100));
 }
 return accessToken(c, { iat, exp: iat + lifetime, ...overrides });
}

/** A door that does not advertise a day gets a five-minute bearer from the Business. A day outlasts a signed policy, so the door
 * itself ends the bearer when a newer policy is adopted, a Pause included. */
export async function dayBearerPhase(c) {
 const lifetime = await advertisedLifetime(c);
 c.add('BASE-AGENT-004.3.day.advertised', lifetime === 86400, 'The protected resource metadata must carry bearer_max_lifetime_seconds 86400. Without it the Business issues five-minute bearers.');
 if (lifetime === undefined) return;
 const status = async token => (await c.mcp('tools/list', {}, { token })).status;
 await c.adopt(autonomousPolicy());
 const first = seconds(c.now), day = await longBearer(c, lifetime, first);
 c.add('BASE-AGENT-004.3.day.admitted', await status(day) === 200, 'A bearer valid for the advertised lifetime must be admitted while no newer policy has been adopted.');
 const close = first + IAT_SKEW_SECONDS - CLOCK_MARGIN;
 const early = await longBearer(c, lifetime, first, { iat: close, exp: close + lifetime });
 c.add('BASE-AGENT-004.3.day.skew', await status(early) === 401, 'A long bearer issued within the clock skew of an adoption cannot be told from one issued before it and must be refused.');
 const renewed = await renewalEnvelope(c, c.adoptedPolicy);
 const push = await c.request('/api/rer/agent-policy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ policy: renewed.policy }) });
 await push.body?.cancel();
 if (push.status === 200) c.adoptedPolicy = structuredClone(renewed.payload);
 c.add('BASE-AGENT-004.3.day.renewal', push.status === 200 && await status(day) === 200, 'Renewing the policy already adopted must not end a day-long bearer.');
 await c.adopt(autonomousPolicy());
 const second = seconds(c.now);
 c.add('BASE-AGENT-004.3.day.revision', await status(day) === 401, 'A day-long bearer issued before the next policy was adopted must be refused on its next request.');
 const fresh = await longBearer(c, lifetime, second);
 c.add('BASE-AGENT-004.3.day.fresh', await status(fresh) === 200, 'A day-long bearer issued after the adoption must be admitted.');
 await c.adopt(autonomousPolicy(), { paused: true });
 const paused = seconds(c.now);
 c.add('BASE-AGENT-004.3.day.pause-live', await status(fresh) === 401, 'A day-long bearer issued before Business Pause must be refused on its next request.');
 const step = c.surface.journey[0], held = await longBearer(c, lifetime, paused);
 c.add('BASE-AGENT-004.3.day.pause', errorCode(await c.stepTool(step, c.args(step, new Map(), { unresolved: true }), { token: held })) === 'agents_paused', 'A day-long bearer issued during Business Pause must not run any tool.');
 await c.adopt(autonomousPolicy());
}
