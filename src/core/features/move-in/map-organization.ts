import { normalizeEmail } from '../../../../modules/operator-auth/index.mjs';
import type { SourceData } from './source';
import { stableId, type Accounting, type NativeValue, type Snapshot } from './model';

type Membership = NonNullable<SourceData['memberships']>[number];
const roles = { owner: 'owner', admin: 'admin', user: 'member' } as const;

export function mapMembership(raw: Membership, snapshot: Snapshot, previouslyReviewed: boolean) {
 const item:Accounting={kind:'memberships',sourceId:raw.uri,name:raw.user.name,outcome:'skipped',reason:''};
 let email:string;
 try{email=normalizeEmail(raw.user.email);}catch{return {item:{...item,outcome:'rejected' as const,reason:'The membership email is invalid for Dial sign-in.'}};}
 const role=roles[raw.role as keyof typeof roles];
 const existing=snapshot.operators.get(email);
 if(!Object.hasOwn(roles,raw.role))item.reason='Calendly membership role has no equivalent in Dial.';
 else if(existing){
  if(existing.role===role&&existing.status==='active'){
   item.outcome='imported';
   item.destinationId=String(existing.id);
   item.reason=existing.display_name===raw.user.name?'Matched an active Dial account with the same email and role.':'Matched an active Dial account with the same email and role. Its existing display name was kept.';
  }else item.reason='This email already has a different Dial role or status. The existing account was kept.';
 }else if(previouslyReviewed)item.reason='Previously reviewed membership has no active matching Dial account. Catch-up does not reactivate it.';
 else if(role==='owner')item.reason='The Calendly owner must match an existing active Dial owner by email.';
 else {
  const created=Date.parse(raw.created_at);
  if(!raw.user.name.trim()||raw.user.name.length>160||!Number.isFinite(created)){
   item.outcome='rejected';
   item.reason='Member name or creation time is invalid.';
  }else if(snapshot.operators.size>=300){
   throw new Error('Over capacity: this import would exceed the 300-person Dial workspace limit. Nothing was saved.');
  }else{
   const id=stableId(raw.uri);
   const row={id,email,display_name:raw.user.name,role,status:'active',version:1,created_at:created};
   snapshot.operators.set(email,row);
   const value:NativeValue={tables:{oa_operators:[row]}};
   return {item:{...item,outcome:'imported' as const,destinationId:id,reason:'Active Dial account created without an invitation.'},value};
  }
 }
 return {item};
}
