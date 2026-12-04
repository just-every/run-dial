import { isDeepStrictEqual } from 'node:util';

async function reviewPage(c, path) {
 const response = await c.personRequest(path);
 if (!response.ok) throw new Error(`Reviews API: HTTP ${response.status}`);
 const { reviews } = await response.json();
 if (!Array.isArray(reviews) || reviews.length > 200) throw new Error('Reviews API must return at most 200 reviews per page');
 const link = response.headers.get('link');
 const next = link?.match(/^<(\/agents\/api\/reviews\?after=([1-9]\d*))>; rel="next"$/);
 if (link !== null && !next) throw new Error('Reviews API must advertise a valid next page');
 return { reviews, path: next?.[1], cursor: next ? Number(next[2]) : 0 };
}

export async function reviewPages(c, { verify = false } = {}) {
 const reviews = [], seen = new Set();
 let path = '/agents/api/reviews', cursor = Infinity;
 for (let page = 0; path; page++) {
  if (page === 100) throw new Error('Review pagination exceeded 100 pages');
  const result = await reviewPage(c, path);
  if (result.path && (!Number.isSafeInteger(result.cursor) || result.cursor >= cursor)) throw new Error('Review cursor must move toward older rows');
  for (const review of result.reviews) {
   if (typeof review?.id !== 'string' || seen.has(review.id)) throw new Error('Review IDs must be unique across pages');
   seen.add(review.id);
   reviews.push(review);
  }
  if (verify && page === 1) {
   const unsigned = await c.request(path);
   await unsigned.body?.cancel();
   c.add('BASE-AGENT-009.4.review-page-session', unsigned.status === 401, 'Reading an older review page requires a native session.');
   c.add('BASE-AGENT-009.4.review-page-replay', isDeepStrictEqual(result, await reviewPage(c, path)), 'Replaying a review cursor must return the same visible rows and next link.');
  }
  ({ path, cursor } = result);
 }
 return reviews;
}
