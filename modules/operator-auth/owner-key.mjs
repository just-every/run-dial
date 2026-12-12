// The owner's own way in that does not depend on mail or on whoever deployed the
// app: an owner key. The signed-in owner makes it once (shown once, kept in their
// password manager) and later pastes it on the sign-in page. A key never opens a
// session itself: it mints the same one-time grant `rer signin` writes
// (owner-signin-grant.mjs) and hands it to the seed's existing /auth/owner-signin,
// so every seed that takes `rer signin` links takes the key with no new schema.
//
// Storage: the key's digest is a row of oa_owner_signins whose id starts with
// "owner-key:" and whose expiry is years away. Every owner-signin consumer accepts
// only grants that expire within OWNER_SIGNIN_SECONDS and hashes tokens under its
// own domain, so a key row can never be used as a link. Making a new key ends the
// owner's earlier one (consumed_at). A key admits only while its operator is an
// active owner in oa_operators (a table, or the view a native seed projects).
import { escapeHtml, securityHeaders, requireOrigin, requirePost } from './http.mjs';
import { pageResponse } from './page.mjs';
import { readInput } from './input.mjs';
import { opaqueToken } from './crypto.mjs';
import { confirmationResponse } from './identity/email-link/confirmation.mjs';
import { OWNER_SIGNIN_PATH, OWNER_SIGNIN_SECONDS, ownerSigninDigest } from './owner-signin-grant.mjs';

export const OWNER_KEY_PATH = '/auth/owner-key';
export const OWNER_KEY_SIGNIN_PATH = '/auth/owner-key/signin';
const KEY_YEARS = 10;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

// 160 random bits in Crockford base32: eight groups of four, easy to read back.
function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out.match(/.{4}/g).join('-');
}
// Spaces, dashes and case do not matter; O reads as 0, I and L as 1.
export function normalizeOwnerKey(value) {
  if (typeof value !== 'string' || value.length > 80) return null;
  const key = value.toUpperCase().replace(/[\s-]/g, '').replaceAll('O', '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{32}$/.test(key) ? key : null;
}
async function keyDigest(key) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`owner-key\0${key}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}
const isForm = request => (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() === 'application/x-www-form-urlencoded';
const json = (value, status = 200) => Response.json(value, { status, headers: securityHeaders() });
const seeOther = location => new Response(null, { status: 303, headers: { ...securityHeaders(), Location: location } });
const day = ms => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(ms);

/** A POST to the seed's own /auth/owner-signin carrying a freshly minted grant, with the browser's
 * own Origin, Host, cookies and client headers, for seeds whose consumer reads a request. */
export function ownerSigninRequest(request, token) {
  const headers = new Headers(request.headers);
  headers.set('content-type', 'application/x-www-form-urlencoded');
  headers.delete('content-length');
  return new Request(new URL(OWNER_SIGNIN_PATH, request.url), { method: 'POST', headers, body: new URLSearchParams({ token }).toString() });
}

/**
 * Serves GET/POST /auth/owner-key (the signed-in owner makes or replaces the key) and
 * GET/POST /auth/owner-key/signin (anyone pastes a key); null for other paths.
 * - db: the D1 database holding oa_owner_signins and oa_operators.
 * - config: the operator-auth configuration (configure()): origin, local, branding.
 * - owner(request): the signed-in active owner's operator id, or null.
 * - signIn(request, token): optional; completes the minted one-time grant through the seed's
 *   own owner sign-in and returns its response. Without it the owner presses Confirm on the
 *   same confirmation page a `rer signin` link shows.
 */
export function createOwnerKeyHandler({ db, config, owner, signIn, clock = Date.now }) {
  const branding = config.branding;
  // Its forms post natively: keep the Origin header they need (no-referrer would send Origin: null).
  const page = (request, heading, content, status = 200) => pageResponse({ branding, heading, content, status, method: request.method, referrer: 'strict-origin' });
  const signInForm = (request, status = 200, notice = '') => page(request, 'Sign in with your owner key', `${notice}<p>Paste the owner key you saved when you made it in this app. It signs in the owner, with or without email.</p>
<form method="post" action="${OWNER_KEY_SIGNIN_PATH}"><label for="owner-key">Owner key</label><input id="owner-key" name="key" type="password" autocomplete="current-password" required maxlength="80" spellcheck="false"><button type="submit">Sign in</button></form>
<p class="secondary-link"><a href="${escapeHtml(branding.signInPath)}">Other ways to sign in</a></p>`, status);

  async function current(operatorId) {
    return db.prepare("SELECT created_at AS createdAt FROM oa_owner_signins WHERE id LIKE 'owner-key:%' AND operator_id=? AND consumed_at IS NULL AND expires_at>? ORDER BY created_at DESC LIMIT 1")
      .bind(operatorId, clock()).first();
  }
  async function make(operatorId) {
    const key = newKey(), id = `owner-key:${crypto.randomUUID()}`, now = clock();
    await db.batch([
      db.prepare("UPDATE oa_owner_signins SET consumed_at=? WHERE id LIKE 'owner-key:%' AND operator_id=? AND consumed_at IS NULL").bind(now, operatorId),
      db.prepare(`INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at)
        SELECT ?,?,o.id,o.version,?,? FROM oa_operators o WHERE o.id=? AND o.role='owner' AND o.status='active'`)
        .bind(id, await keyDigest(normalizeOwnerKey(key)), now, now + KEY_YEARS * 365 * 86400000, operatorId),
    ]);
    const made = await db.prepare('SELECT id FROM oa_owner_signins WHERE id=?').bind(id).first();
    return made ? { key, createdAt: now } : null;
  }
  // The key's owner, still an active owner, gets one fresh one-time grant at their current version.
  async function mint(key) {
    const now = clock(), token = opaqueToken(), id = crypto.randomUUID();
    const row = await db.prepare(`INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at)
      SELECT ?,?,o.id,o.version,?,? FROM oa_owner_signins k JOIN oa_operators o ON o.id=k.operator_id
      WHERE k.token_hash=? AND k.id LIKE 'owner-key:%' AND k.consumed_at IS NULL AND k.expires_at>? AND o.role='owner' AND o.status='active' LIMIT 1
      RETURNING id`).bind(id, await ownerSigninDigest(token), now, now + OWNER_SIGNIN_SECONDS * 1000, await keyDigest(key), now).first();
    return row?.id === id ? token : null;
  }

  return async function ownerKey(request) {
    const path = new URL(request.url).pathname;
    if (path !== OWNER_KEY_PATH && path !== OWNER_KEY_SIGNIN_PATH) return null;
    requireOrigin(request, config);
    if (!['GET', 'HEAD', 'POST'].includes(request.method)) return json({ error: 'method_not_allowed' }, 405);
    if (path === OWNER_KEY_SIGNIN_PATH) {
      if (request.method !== 'POST') return signInForm(request);
      requirePost(request, config);
      const key = normalizeOwnerKey((await readInput(request)).key);
      const token = key && await mint(key);
      if (!token) return isForm(request)
        ? signInForm(request, 400, '<p class="notice" role="alert">That owner key did not work. Check it and try again, or use another way to sign in.</p>')
        : json({ error: 'invalid_owner_key' }, 400);
      return signIn ? signIn(request, token)
        : confirmationResponse({ branding, preview: { kind: 'owner', expiresInMinutes: OWNER_SIGNIN_SECONDS / 60 }, token, method: 'GET', action: OWNER_SIGNIN_PATH });
    }
    const operatorId = await owner(request);
    if (!operatorId) {
      if (request.method === 'POST' && !isForm(request)) return json({ error: 'owner_required' }, 403);
      const signin = new URL(branding.signInPath, config.origin);
      signin.searchParams.set('returnTo', OWNER_KEY_PATH);
      return seeOther(signin.pathname + signin.search);
    }
    if (request.method === 'POST') {
      requirePost(request, config);
      const made = await make(operatorId);
      if (!made) return isForm(request) ? page(request, 'No owner key was made', '<p>Only an active owner can make an owner key.</p><a class="action" href="/app">Back to the app</a>', 403) : json({ error: 'owner_required' }, 403);
      if (!isForm(request)) return json(made, 201);
      return page(request, 'Save your owner key', `<p>This is the only time it is shown. Keep it in your password manager. Any earlier owner key no longer works.</p>
<label for="made-key">Owner key</label><input id="made-key" type="text" readonly value="${escapeHtml(made.key)}" spellcheck="false" autocomplete="off">
<p>To sign in on any device, with or without email: open ${escapeHtml(new URL(branding.signInPath, config.origin).href)}, choose <strong>Sign in with your owner key</strong> and paste it.</p>
<a class="action" href="/app">Done</a>`, 201);
    }
    const held = await current(operatorId);
    return page(request, 'Your owner key', `<p>${held ? `You made your owner key on ${day(held.createdAt)}. It signs you in from the sign-in page, with or without email.` : 'An owner key lets you sign in without email and without anyone else. It is shown once: keep it in your password manager.'}</p>
<form method="post" action="${OWNER_KEY_PATH}"><button type="submit">${held ? 'Make a new owner key' : 'Make an owner key'}</button></form>
${held ? '<p class="secondary-link">A new key replaces this one: the old key stops working.</p>' : ''}<p class="secondary-link"><a href="/app">Back to the app</a></p>`);
  };
}
