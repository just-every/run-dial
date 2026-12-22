import { isDeepStrictEqual } from 'node:util';

const reviewPath = '/agents/api/reviews';
const maxPages = 100;

async function readPage(c, path, after) {
 let response;
 try { response = await c.personRequest(path); }
 catch { throw new Error('Signed review page request failed'); }
 if (!response.ok) {
  try { await response.body?.cancel(); }
  catch { throw new Error('Reviews API response body cleanup failed'); }
  throw new Error('Reviews API returned an unsuccessful response');
 }
 let body;
 try { body = await response.json(); }
 catch { throw new Error('Reviews API response body could not be read as JSON'); }
 if (!Array.isArray(body?.reviews)) throw new Error('Reviews API must return reviews');
 if (body.reviews.length > 200) throw new Error('Reviews API must return at most 200 reviews per page');
 const link = response.headers.get('link');
 if (link === null) return { reviews: body.reviews, next: null };
 // Only send the session to the relative review endpoint and a strictly older cursor.
 const match = /^<\/agents\/api\/reviews\?after=([1-9]\d*)>;\s*rel="next"$/.exec(link);
 if (!match) throw new Error('Reviews API must advertise a valid next page');
 const next = Number(match[1]);
 if (!Number.isSafeInteger(next) || next >= after) throw new Error('Review cursor must move toward older rows');
 return { reviews: body.reviews, next };
}

async function isUnsignedRefusal(response) {
 try {
  const bytes = await response.arrayBuffer();
  if (response.status !== 401) return false;
  if (bytes.byteLength === 0) return true;
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (!isDeepStrictEqual(JSON.parse(text), { code: 'unauthenticated' })) return false;
  // JSON.parse collapses duplicate keys. Require only the refusal's key and value.
  return text.match(/"(?:[^"\\]|\\.)*"/g)?.length === 2;
 } catch {
  return false;
 }
}

async function verifyContinuation(c, path, after, result, page) {
 let response;
 try { response = await c.request(path); }
 catch { throw new Error('Unsigned review continuation request failed'); }
 const refused = await isUnsignedRefusal(response);
 const suffix = page === 1 ? '' : `.${page}`;
 c.add(`BASE-AGENT-009.4.review-page-session${suffix}`, refused, 'An unsigned continuation must return 401 with a readable empty body or the unauthenticated refusal.');
 const replay = await readPage(c, path, after);
 c.add(`BASE-AGENT-009.4.review-page-replay${suffix}`, isDeepStrictEqual(result, replay), 'Replaying a review cursor must return the same visible rows in order and the same continuation.');
}

// Approval and review visibility follows the acting sponsor even when the
// installation owner can audit the corresponding decision.
export function reviewerFor(c, agentId) {
 return c.byAgent?.get(agentId) ?? c;
}

export async function sponsorReviews(c, rows, options) {
 const pages = new Map();
 for (const row of rows) {
  if (!row.review && row.decision !== 'review') continue;
  const actor = reviewerFor(c, row.agent?.id);
  if (!pages.has(actor)) pages.set(actor, await reviewPages(actor, options));
 }
 return pages;
}

/** Read all visible reviews. The audit also probes each continuation on stable data. */
export async function reviewPages(c, { verify = false } = {}) {
 const reviews = [], seen = new Set();
 let path = reviewPath, after = Infinity;
 for (let page = 0; page < maxPages; page++) {
  const result = await readPage(c, path, after);
  if (verify && page > 0) await verifyContinuation(c, path, after, result, page);
  for (const review of result.reviews) {
   if (typeof review?.id !== 'string' || seen.has(review.id)) throw new Error('Reviews API must return unique review IDs');
   seen.add(review.id);
   reviews.push(review);
  }
  if (result.next === null) return reviews;
  after = result.next;
  path = `${reviewPath}?after=${after}`;
 }
 throw new Error(`Review pagination exceeded ${maxPages} pages`);
}
