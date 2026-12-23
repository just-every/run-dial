import type { SourceData } from './source';
import { stableId, type Choices, type Host, type Snapshot } from './model';

/** The added person an old event type and its bookings go to, or null for the first person. `left`: they take no bookings any more. */
export type Owner={person:Host|null;left?:true};
/** The person's id for each old event type of a saved move, null for the first person. Empty when it was all the first person's. */
export type PlannedOwners=Record<string,string|null>;

/** The added person with this id or handle, or null for the first person. */
export function personNamed(people:Host[],given:string){const person=people.find(({id,handle})=>id===given||handle===given);if(!person)throw new Error(`Nobody who takes bookings here has the id or handle ${given}. Nothing was saved.`);return person.first?null:person;}

/** One saved calendar can hold the visits of several people. An event type already here keeps its person. Any other goes
 * to the person chosen for it, then to the one an earlier move of this calendar gave it, then to the one whose files these are. */
export function ownersOf(data:SourceData,choices:Choices,{people,events,owners}:Pick<Snapshot,'people'|'events'|'owners'>,earlier:PlannedOwners={}):(eventType:string)=>Owner{
 const standard=choices.person===undefined?null:personNamed(people,choices.person),chosen=new Map(Object.entries(choices.people??{}).map(([eventType,given])=>[eventType,personNamed(people,given)]));
 const names=new Map(data.event_types.map(type=>[type.uri,type.name??type.uri])),held=new Set([...names.keys(),...data.scheduled_events.map(event=>event.event_type)]);
 for(const [eventType,person] of chosen){
  if(!held.has(eventType))throw new Error('One of the choices in people names an event type these files do not hold. Take each sourceId from the preview. Nothing was saved.');
  const id=stableId(eventType);
  if(events.has(id)&&(owners.get(id)??null)!==(person?.id??null))throw new Error(`The event type ${names.get(eventType)??''} is already in Dial with another person, and its bookings follow it. Leave it out of people. Nothing was saved.`);
 }
 return eventType=>{
  const id=stableId(eventType),here=events.has(id);
  if(!here&&chosen.has(eventType))return {person:chosen.get(eventType)!};
  if(!here&&!(eventType in earlier))return {person:standard};
  const owner=here?owners.get(id):earlier[eventType];if(!owner)return {person:null};
  const person=people.find(item=>item.id===owner);return person?{person}:{person:null,left:true};
 };
}
