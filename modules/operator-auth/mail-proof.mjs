import { reserveProof } from './mail-proof-reservation.mjs';
import { constantEqual, hashToken, validToken } from './crypto.mjs';
import { deny } from './errors.mjs';
import { requirePost } from './http.mjs';
import { safeProviderMessageId } from '../mail/src/core/transport.mjs';
import { sendSenderTest } from '../mail/src/sender-test.mjs';

export const MAIL_PROOF_PATH = '/auth/rer-mail-proof';
export const MAIL_PROOF_PROTOCOL = 'rer-mail-proof/1';
const lifetime = 60_000;

export function mailProofSignature(secret, { origin, fingerprint, versionId, nonce, expiresAt }) {
  return hashToken(secret, MAIL_PROOF_PROTOCOL, JSON.stringify([origin, fingerprint, versionId, nonce, expiresAt]));
}

function deliveryMode({ MAIL_PROVIDER, MAIL_RELAY_URL }) {
  if (MAIL_PROVIDER === 'cloudflare') return 'cloudflare';
  if (MAIL_PROVIDER !== 'rer') return null;
  // The owner-path walk binds mail.sender to its HTTPS loopback recorder relay.
  const relay = typeof MAIL_RELAY_URL === 'string' && URL.parse(MAIL_RELAY_URL);
  if (relay?.protocol === 'https:' && relay.port && relay.pathname === '/api/managed-mail/send' &&
      !relay.username && !relay.password && !relay.search && !relay.hash && ['127.0.0.1', 'localhost'].includes(relay.hostname)) return 'recorder';
  return relay?.protocol === 'https:' && !relay.username && !relay.password && !relay.search && !relay.hash ? 'rer' : null;
}

export function ownerMailProof({ config, store, clock, mailSender, deployment }) {
  if (!deployment?.RER_DEPLOY_FINGERPRINT || !deployment.RER_VERSION?.id || config.local) return undefined;
  const { RER_DEPLOY_FINGERPRINT: fingerprint, RER_VERSION: { id: versionId }, RER_DEPLOY_VERSION: version } = deployment;
  const mode = deliveryMode(deployment);
  const provider = deployment.MAIL_PROVIDER?.trim();
  // Only an explicit non-delivering mode can skip the send. An incomplete
  // production binding must stay visible to the checkout running smoke.
  const configured = deployment.RER_DEMO === '1' || ['none', 'development'].includes(provider) ? 'none'
    : mode && mailSender && config.MAIL_FROM ? 'available' : 'unverifiable';
  // Older smoke clients cannot read a production relay receipt. They must stop before sending.
  const availability = request => configured === 'available' && mode === 'rer' && request.headers.get('rer-mail-proof') !== MAIL_PROOF_PROTOCOL
    ? 'unverifiable' : configured;
  const proof = { protocol: MAIL_PROOF_PROTOCOL, versionId, ...(version ? { version } : {}) };
  async function send(request, input) {
    requirePost(request, config);
    const { nonce, expiresAt, signature } = input;
    const now = clock();
    if (Object.keys(input).length !== 3 || !validToken(nonce) || !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + lifetime ||
        !constantEqual(signature, await mailProofSignature(config.SESSION_SECRET, { origin: config.origin, fingerprint, versionId, nonce, expiresAt }))) deny('invalid_mail_proof', 403);
    const state = availability(request);
    if (state !== 'available') return { ...proof, status: state };

    const key = `mail-proof:${nonce}`;
    const window = Math.floor(expiresAt / (config.limitWindowSeconds * 1000));
    if (!await reserveProof(store, mode, key, window, config.OWNER_EMAIL, config.ownerMailRestoreGenerationSql)) {
      if (await store.first('SELECT key FROM oa_limits WHERE key=?', [key])) deny('invalid_mail_proof', 403);
      return { ...proof, status: 'unverified' };
    }

    // The proof carries no link, customer data, destination or caller-supplied content.
    let result;
    try {
      result = await sendSenderTest(mailSender, config.OWNER_EMAIL, { deliveryId: crypto.randomUUID(), from: config.MAIL_FROM,
        subject: 'Run Edit Run mail check', text: 'Your deployed tool sent this message when its mail was checked.',
        ...(mode === 'cloudflare' ? {} : { messageKey: `rer-mail-proof:${nonce}` }) });
    } catch { return { ...proof, status: 'unconfirmed', mode }; }
    if (result?.provider !== (mode === 'recorder' ? 'rer' : mode)) return { ...proof, status: 'unconfirmed', mode };
    if (result.status === 'rejected' || result.status === 'rate_limited') return { ...proof, status: result.status, mode };
    const providerMessageId = safeProviderMessageId(result?.providerMessageId);
    if (result.status !== 'accepted' || !providerMessageId) return { ...proof, status: 'unconfirmed', mode };
    return { ...proof, status: 'accepted', mode, providerMessageId };
  }
  return { availability, send };
}
