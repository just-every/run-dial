import { stableId } from './model';

type Row=Record<string,unknown>;
const text=(value:unknown)=>typeof value==='string'?value.trim():'';
/** The telephone number an old record holds for its client: its own field, the number the host was to call, or their answer. */
export function sourcePhone(invitee:object,event:object|undefined){
 const row=invitee as Row,loc=(event as {location?:Row}|undefined)?.location;
 const answers=Array.isArray(row.questions_and_answers)?row.questions_and_answers as Row[]:[];
 const answered=answers.find(item=>/\b(?:tele)?phone\b|\bmobile\b|\bcell\b/iu.test(text(item.question))&&/^\+?[\d\s()./-]{6,30}$/u.test(text(item.answer)));
 return text(row.phone)||text(row.text_reminder_number)||(loc?.type==='outbound_call'?text(loc.location):'')||text(answered?.answer);
}
/** Whom an old record means: their address, or a reference when it holds none. The same name with the same telephone
 * number is one client. Without a number nothing says so, and each visit keeps a client of its own that the desk can merge. */
export function sourceClient(invitee:object,event:object|undefined){
 const row=invitee as Row,email=text(row.email);
 if(email)return email;
 const phone=sourcePhone(invitee,event).replace(/\D/gu,'').replace(/^00/u,'');
 return `no-email:${stableId(phone?`client:${text(row.name).normalize('NFKC').toLowerCase()}:${phone}`:`client:${text(row.uri)}`).toLowerCase()}`;
}
