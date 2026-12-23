import { sha256 } from '../../../../modules/import-kit/src/provenance/identity.ts';
import type { Json } from '../../../../modules/import-kit/src/types.ts';
export type Row=Record<string,string|number|null>;
export type NativeValue={tables:Record<string,Row[]>};
export type Outcome='imported'|'changed'|'skipped'|'rejected';
export type Accounting={kind:'profile'|'eventTypes'|'questions'|'locations'|'availability'|'overrides'|'settings'|'bookings';sourceId:string;name:string;outcome:Outcome;reason:string;startAt?:string;bookingOutcome?:'toImport'|'past'|'cancelled'|'severalInvitees'|'skippedEvent'|'overlapping'|'invalid'|'movedAtSource'};
/** The added person whose calendar a saved schedule fills. Nobody named is the first person, whose profile is the host's. */
export type Person=Row&{id:string;name:string;handle:string;timezone:string};
export type Choices={person?:string;skipEvents?:string[];zone?:string;skipAvailability?:string[];locations?:Record<string,{type:'google_meet'|'fixed_link'|'phone'|'in_person';value:string;label:string}>};
export type Snapshot={profile:Row|null;slugs:string[];busy:Array<{id:string;start:string;end:string;occupiedStart:string;occupiedEnd:string;hold?:'paying'|'offered'|'requested'}>;existing:Set<string>;events:Map<string,Row>};
export function stableId(key:string){const hex=sha256(key).slice(0,32);let n=BigInt(`0x${hex}`);const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ';let out='';for(let i=0;i<26;i++){out=alphabet[Number(n&31n)]+out;n>>=5n;}return out;}
export function json(value:unknown):Json{return JSON.parse(JSON.stringify(value)) as Json;}
export function validZone(zone:string){return zone==='UTC'||Intl.supportedValuesOf('timeZone').includes(zone);}
/** A source may write a zone's newer or older name, such as Asia/Kolkata. Keep the one spelling Dial accepts. */
export function canonicalZone(zone:string|null|undefined){if(!zone)return undefined;try{const name=new Intl.DateTimeFormat('en',{timeZone:zone}).resolvedOptions().timeZone;return validZone(name)?name:undefined;}catch{return undefined;}}
export function hostDate(instant:string,zone:string){return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(instant));}
export function safeText(value:unknown,max:number,label:string){if(typeof value!=='string'||value.length>max)throw new Error(`${label} exceeds ${max} characters or is missing.`);return value;}
