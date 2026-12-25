import { sha256 } from '../../../../modules/import-kit/src/provenance/identity.ts';
import type { Json } from '../../../../modules/import-kit/src/types.ts';
export type Row=Record<string,string|number|null>;
export type NativeValue={tables:Record<string,Row[]>};
export type Outcome='imported'|'changed'|'skipped'|'rejected';
export type Accounting={kind:'profile'|'eventTypes'|'questions'|'locations'|'availability'|'overrides'|'settings'|'bookings';sourceId:string;name:string;outcome:Outcome;reason:string;startAt?:string;bookingOutcome?:'toImport'|'past'|'cancelled'|'severalInvitees'|'skippedEvent'|'overlapping'|'invalid'|'movedAtSource'};
export type Choices={skipEvents?:string[];zone?:string;skipAvailability?:string[];locations?:Record<string,{type:'google_meet'|'fixed_link'|'phone'|'in_person';value:string;label:string}>;/** Whose calendar the files fill, by id or handle; the first person's without it. */person?:string;/** Another person for one old event type and its bookings. */people?:Record<string,string>};
export type Host={id:string;handle:string;name:string;timezone:string;first:boolean};
/** `person` is the added person whose time it is; absent or null is the first person's. `owners` holds the added person of each event type here,
 * `holders` whose calendar each moved-in booking is on. */
export type Snapshot={profile:Row|null;slugs:string[];busy:Array<{id:string;start:string;end:string;occupiedStart:string;occupiedEnd:string;hold?:'paying'|'offered'|'requested';person?:string|null}>;existing:Set<string>;events:Map<string,Row>;people:Host[];owners:Map<string,string>;holders:Map<string,{person:string|null;cancelled:boolean}>};
export function stableId(key:string){const hex=sha256(key).slice(0,32);let n=BigInt(`0x${hex}`);const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ';let out='';for(let i=0;i<26;i++){out=alphabet[Number(n&31n)]+out;n>>=5n;}return out;}
export function json(value:unknown):Json{return JSON.parse(JSON.stringify(value)) as Json;}
export function validZone(zone:string){return zone==='UTC'||Intl.supportedValuesOf('timeZone').includes(zone);}
/** A source may write a zone's newer or older name, such as Asia/Kolkata. Keep the one spelling Dial accepts. */
export function canonicalZone(zone:string|null|undefined){if(!zone)return undefined;try{const name=new Intl.DateTimeFormat('en',{timeZone:zone}).resolvedOptions().timeZone;return validZone(name)?name:undefined;}catch{return undefined;}}
export function hostDate(instant:string,zone:string){return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(instant));}
export function safeText(value:unknown,max:number,label:string){if(typeof value!=='string'||value.length>max)throw new Error(`${label} exceeds ${max} characters or is missing.`);return value;}
