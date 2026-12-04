import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { serveHosted, HOSTED_ORIGIN as origin } from '@runeditrun/rer/internal/cli/hosted-output.mjs';
import { accessToken, heldPolicy, policyEnvelope, seconds, signJws } from '../../modules/agent-door/conformance/crypto.mjs';
import { createProtocol } from '../../modules/agent-door/conformance/protocol.mjs';
import { eventInput, profile } from './native-owner.mjs';
import providerEdge from './provider-edge.mjs';

export const subject = 'custody-subject@example.invalid';
export const privateNote = 'Private synthetic custody note';

export async function custodyFixture(root) {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const kid = randomUUID(), installationId = randomUUID(), issuer = 'https://custody-signer.example.invalid';
  const business = randomUUID(), sub = randomUUID(), email = 'custody-owner@example.invalid';
  const key = await crypto.subtle.exportKey('jwk', publicKey);
  const mail = randomUUID();
  const hosted = await serveHosted(root, { bindings: { OWNER_EMAIL: email, SETUP_TOKEN: randomUUID(),
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_APP_ORIGIN: origin,
    MAIL_PROVIDER: 'sendgrid', MAIL_FROM: 'noreply@dial.test', MAIL_API_KEY: mail,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: { ...key, kid, alg: 'ES256', use: 'sig' } }) },
  outboundService: request => providerEdge.fetch(request, { fixture: { accessToken: mail } }) });
  try {
    const fetch = (url, init = {}) => hosted.fetch(new URL(url, origin).href.slice(origin.length + 1), init);
    const sign = async (type, claims) => {
      const iat = seconds();
      return signJws(privateKey, kid, type, { v: 1, iss: issuer, aud: origin, jti: randomUUID(), iat, exp: iat + 60, ...claims });
    };
    const post = (path, body, headers = {}) => fetch(path, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const claim = await sign('rer-owner-claim+jwt', { installationId, email });
    const owner = await post('/auth/owner-claim', { token: claim, displayName: 'Custody owner', returnTo: '/app' });
    assert.equal(owner.status, 303);
    const cookie = owner.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
    await owner.body?.cancel();
    const settings = await sign('rer-business-settings+jwt', { sub: installationId, business, owner_id: sub, email, rev: 1, values: {}, logo: null, team: null });
    const paired = await post('/api/rer/business-settings', { settings });
    assert.equal(paired.status, 200);
    await paired.body?.cancel();
    const context = createProtocol({ fetch, origin, person: { email, cookie, sub }, signer: { issuer, installationId, kid, privateKey }, business,
      consent: randomUUID(), agentId: randomUUID(), seq: 0, revision: 0, points: [], surface: { seed: 'dial', tools: ['dial:read', 'dial:write'].map(scope => ({ scope })) } });
    const data = async (path, body, method = 'POST') => {
      const response = await context.personRequest(path, { method, body: JSON.stringify(body) });
      assert.ok(response.ok, `${path} returned HTTP ${response.status}`);
      return response.json();
    };
    const makeBooking = async () => {
      await data('/api/app/profile', profile, 'PATCH');
      const event = await data('/api/app/event-types', eventInput());
      await data(`/api/app/event-types/${event.id}/publish`, {});
      const date = new Date(Date.now() + 3 * 86400000); date.setUTCHours(12, 0, 0, 0);
      const selection = { startAt: date.toISOString(), inviteeTimezone: 'UTC' };
      const path = `/api/public/book/${profile.handle}/${event.slug}`;
      const selected = await data(`${path}/selection`, selection);
      return data(`${path}/confirm`, { ...selection, nonce: selected.nonce, name: 'Synthetic custody subject', email: subject, answers: {} });
    };
    const erase = async () => {
      const { confirmation, expiresAt } = await data('/api/app/privacy/preview', { email: subject });
      const receipt = await data('/api/app/privacy/erase', { email: subject, confirmation, expiresAt });
      assert.equal(receipt.localComplete, true);
      return receipt;
    };
    const pull = async (after, overrides = {}) => {
      const response = await post('/api/rer/agent-decisions', { pull: await sign('rer-agent-decisions+jwt', { sub: installationId, business, after, limit: 200, ...overrides }) });
      return { status: response.status, body: await response.json().catch(() => null) };
    };
    // Use the actual adopted policy without requiring the focused probes to enumerate every registry entry.
    const adopt = async (document = heldPolicy()) => {
      const { policy, payload } = await policyEnvelope(context, document);
      const adopted = await post('/api/rer/agent-policy', { policy });
      assert.equal(adopted.status, 200);
      await adopted.body?.cancel();
      context.seq = payload.seq;
      context.revision = payload.revision;
    };
    await adopt();
    return { context, fetch, data, makeBooking, erase, pull, adopt, db: await hosted.database('DB'), close: hosted.close,
      accessToken: scope => accessToken(context, { scope }) };
  } catch (error) { await hosted.close(); throw error; }
}
