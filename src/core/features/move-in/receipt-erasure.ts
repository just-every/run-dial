import type { ImportPlan } from '../../../../modules/import-kit/src/types.ts';
import type { D1FieldRedaction } from '../../../../modules/import-kit/src/d1/index.ts';
import type { Accounting } from './model';

/** Receipts can repeat a person's identifier in a booking or a later capture's
 * metadata. Match their exact leaves. Preserve a label or destination that a
 * peer owns at the same path in a different record. */
export function receiptRedactions(plans: Iterable<ImportPlan>, sourceIds: Set<string>): D1FieldRedaction[] {
 if (!sourceIds.size) return [];
 const fields = new Map<string,D1FieldRedaction>();
 const shared = new Set<string>();
 for (const plan of plans) for (const entry of plan.entries) {
  const items = (entry.source.payload as {accounting?: Accounting[]}).accounting ?? [];
  for (const [index,item] of items.entries()) {
   const subject = sourceIds.has(item.sourceId);
   for (const key of ['sourceId','name','destinationId'] as const) {
    const value = item[key];
    if (!value) continue;
    const path = ['accounting',index,key];
    const identity = JSON.stringify([path,value]);
    if (subject) fields.set(identity,{path,value,optional:true});
    else shared.add(identity);
   }
  }
 }
 return [...fields].filter(([identity])=>!shared.has(identity)).map(([,field])=>field);
}
