import type { SourceData } from './source';
import { sourceRecordId } from './calendly-source';
import type { Accounting } from './model';

export function organizationSources(data:SourceData):Accounting[]{
 return [
  ...(data.invitations??[]).map(row=>({
   kind:'invitations' as const,sourceId:row.uri,name:`Calendly invitation (${row.status})`,outcome:'skipped' as const,
   reason:'Invitation history has no Dial record. Only current memberships qualify for access, and no invitation is sent.',
  })),
  ...data.schedules.map(row=>({
   kind:'schedules' as const,sourceId:row.uri,name:row.name,outcome:'skipped' as const,
   reason:'The organization import does not create a named Dial schedule. Any copied intervals are accounted for under the event type that uses them.',
  })),
 ];
}

export function eventAvailabilityItems(data:SourceData,eventId:string,carried:boolean):Accounting[]{
 const associations=data.event_availability.filter(row=>row.event_type===eventId);
 return associations.map(row=>({
  kind:'eventAvailability',sourceId:sourceRecordId(row),name:typeof row.availability_rule.name==='string'?row.availability_rule.name:'Event availability',outcome:carried&&associations.length===1?'changed':'skipped',
  reason:carried&&associations.length===1?(row.availability_rule.uri?'Intervals were copied to this event. The link to a named Calendly schedule is not portable.':'Custom intervals were copied to this event.'):'No intervals were carried for this association. See the event type and availability rows for the reason.',
 }));
}

export function fieldLosses(sourceId:string,record:Record<string,unknown>,fields:Record<string,string>):Accounting[]{
 return Object.entries(fields).flatMap(([field,reason])=>{
  const value=record[field];
  if(value==null||value===''||(Array.isArray(value)&&!value.length))return [];
  return [{kind:'sourceFields',sourceId,name:field,outcome:'skipped',reason}];
 });
}

export const inviteeFields={
 cancel_url:'Calendly’s private cancellation link remains with Calendly.',
 reschedule_url:'Calendly’s private rescheduling link remains with Calendly.',
 tracking:'Calendly tracking metadata is not copied.',
 payment:'Calendly payment records are not copied or charged.',
 text_reminder_number:'Calendly SMS reminder numbers are not copied or contacted.',
 old_invitee:'The Calendly reschedule chain is not linked in Dial.',
 new_invitee:'The Calendly reschedule chain is not linked in Dial.',
 routing_form_submission:'The Calendly routing submission is not copied.',
 no_show:'Calendly attendance was not supplied as a Dial attendance record.',
};
