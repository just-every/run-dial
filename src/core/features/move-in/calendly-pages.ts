import type { Resource, SourceData } from './calendly-source';

export type CollectionChain = {resource: Resource; parents: Set<string>};

/** The downloader starts one paginated collection per parent, including an
 * empty first page. File hashes alone cannot detect a whole missing collection. */
export function verifyCollectionChains(chains:CollectionChain[], data:Required<SourceData>) {
 const expected = {
  memberships:1, invitations:1, event_types:1, scheduled_events:1,
  schedules:new Set(data.memberships.map(row=>row.user.uri)),
  event_availability:new Set(data.event_types.map(row=>row.uri)),
  invitees:new Set(data.scheduled_events.map(row=>row.uri)),
 };
 for (const [resource,parents] of Object.entries(expected)) {
  const groups=chains.filter(chain=>chain.resource===resource);
  const needed=typeof parents==='number'?parents:parents.size;
  if (groups.length!==needed) throw new Error(`Incomplete organization capture: expected ${needed} ${resource} collections, received ${groups.length}.`);
  if (typeof parents==='number') continue;
  const seen=new Set<string>();
  for (const group of groups) {
   for (const parent of group.parents) {
    if (group.parents.size!==1||!parents.has(parent)||seen.has(parent)) throw new Error(`Invalid or repeated parent in the ${resource} collections.`);
    seen.add(parent);
   }
  }
 }
}
