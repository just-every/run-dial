import type { ImportPlan } from '../../../../modules/import-kit/src/d1/index.ts';
import { stableId } from './model';

const mark='#waiting-';
/** The name a capture saves a coming booking under when Dial cannot hold it. Saved under its own, no later capture could
 * bring it in once its client has an address or its time is free. */
export const waitingName=(sourceId:string,review:string)=>`${sourceId}${mark}${review.slice(0,16)}`;
/** The ID in Dial of the booking such a record is about. */
export const waitsFor=({kind,sourceId}:{kind:string;sourceId:string})=>kind==='booking'&&sourceId.includes(mark)?stableId(sourceId.split(mark)[0]):undefined;
/** The bookings this capture could not hold and the next capture of the same account judges again. */
export const waitingIn=(plan:ImportPlan)=>new Set(plan.entries.flatMap(({source})=>waitsFor(source)??[]));
