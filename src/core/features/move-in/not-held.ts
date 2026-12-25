import type { ImportPlan } from '../../../../modules/import-kit/src/d1/index.ts';
import { stableId } from './model';

const mark='#waiting-';
/** The name a capture saves a coming booking under when Dial cannot hold it. Saved under its own, no later capture could
 * bring it in once its time is free. A payment seen later for a visit that is here goes by such a name too. */
export const waitingName=(sourceId:string,review:string)=>`${sourceId}${mark}${review.slice(0,16)}`;
/** The booking's own name at the old service, whichever name a capture saved it under. */
export const ownName=(sourceId:string)=>sourceId.split(mark)[0];
/** The ID in Dial of the booking such a record is about. */
export const waitsFor=({kind,sourceId}:{kind:string;sourceId:string})=>kind==='booking'&&sourceId.includes(mark)?stableId(ownName(sourceId)):undefined;
/** The booking in Dial that a colleague's calendar holds for the visit such a record is about, also after the visit moved. */
export const heldAs=({kind,payload}:{kind:string;payload:unknown})=>kind==='booking'?(payload as {raw?:{booking?:string}}|null)?.raw?.booking:undefined;
/** The bookings this capture could not hold and the next capture of the same account judges again. */
export const waitingIn=(plan:ImportPlan)=>new Set(plan.entries.flatMap(({source})=>waitsFor(source)??[]));
