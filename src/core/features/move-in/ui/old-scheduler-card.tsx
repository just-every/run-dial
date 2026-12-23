import { useEffect, useState } from 'react';
import { workspaceFetch } from '../../../app/workspace-reads';
import { useHydrated } from '../../../app/use-hydrated';
import { Button, Card, fileInputClassName, Input } from '../../../app/ui/primitives';
import type { Comparison } from '../comparison';

type Answer=Comparison['answer']&Omit<Comparison,'answer'>;
const better={old:'The old service did better',new:'Dial did better',same:'The same'} as const;
const time=(value:string,zone:string)=>new Intl.DateTimeFormat('en',{timeZone:zone,dateStyle:'medium',timeStyle:'short'}).format(new Date(value));

/** What Dial would have done with the old scheduler's own past bookings, case by case. Reading it changes nothing. */
export function OldSchedulerCard({className=''}:{className?:string}){
 // Folded, the form is one keyboard stop on a long page instead of ten.
 const hydrated=useHydrated(),[open,setOpen]=useState(false),[from,setFrom]=useState(''),[through,setThrough]=useState(''),[files,setFiles]=useState<File[]>([]),[answer,setAnswer]=useState<Answer>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 // A link names one of several people here; without a name the answer is the first person's.
 const [person,setPerson]=useState('');
 async function compare(dates:{from:string;through:string},chosen:File[],whose=person){
  setBusy(true);setError('');setAnswer(undefined);
  try{
   const body=new FormData();chosen.forEach(file=>body.append('files',file));
   body.set('options',JSON.stringify({choices:whose?{person:whose}:{},asOf:new Date().toISOString(),...(dates.from?{fromDate:dates.from}:{}),...(dates.through?{throughDate:dates.through}:{})}));
   const response=await (chosen.length?workspaceFetch('/api/app/move-in/compare',{method:'POST',body}):workspaceFetch(`/api/app/move-in/comparison?${new URLSearchParams({...dates,...(whose?{person:whose}:{})})}`));
   const result=await response.json() as Answer&{error?:{message?:string}};
   if(!response.ok)throw new Error(result.error?.message??'The comparison could not be made.');
   setAnswer(result);
  }catch(e){setError(e instanceof Error?e.message:'The comparison could not be made.');}finally{setBusy(false);}
 }
 // A link to this card names its period and opens on the answer.
 useEffect(()=>{
  if(window.location.hash!=='#old-scheduler')return;
  const query=new URLSearchParams(window.location.search),dates={from:query.get('from')??'',through:query.get('through')??''},whose=query.get('person')??'';
  setFrom(dates.from);setThrough(dates.through);setPerson(whose);setOpen(true);void compare(dates,[],whose);
 },[]);
 return <Card id="old-scheduler" className={`min-w-0 space-y-4 p-5 sm:p-6 ${className}`}>
  <div><h2 className="text-xl font-bold">If you had already switched</h2><p className="mt-2 text-sm leading-6 text-soft">See what Dial would have done with your old scheduler’s own past bookings. It uses the imports saved above, or files you choose here. Nothing is saved, changed or sent.</p></div>
  <details open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary className="cursor-pointer font-semibold max-sm:min-h-11 max-sm:py-2.5">Choose what to compare</summary><div className="mt-4 space-y-4">
  <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-2 text-sm font-[650]">First day<Input type="date" value={from} disabled={!hydrated||busy} onChange={e=>setFrom(e.target.value)}/></label><label className="grid gap-2 text-sm font-[650]">Last day<Input type="date" value={through} disabled={!hydrated||busy} onChange={e=>setThrough(e.target.value)}/></label></div>
  <p className="text-sm">Leave both empty for the last full month.</p>
  <label className="grid gap-2 text-sm font-[650]">Saved files to compare, if they are not imported<Input className={fileInputClassName} type="file" accept=".json,.csv,.ics" multiple disabled={!hydrated||busy} onChange={e=>setFiles(Array.from(e.target.files??[]))}/></label>
  <Button type="button" disabled={!hydrated||busy} onClick={()=>void compare({from,through},files)}>{busy?'Comparing…':'Compare'}</Button>
  </div></details>
  {error?<p role="alert" className="break-words rounded-[14px] bg-danger-wash p-3 text-sm leading-6 text-danger">{error}</p>:null}
  {answer?<div className="space-y-4 text-sm">
   <p role="status" className="break-words text-base font-semibold">{answer.headline}</p>
   {answer.measures.length?<ul className="space-y-3">{answer.measures.map(item=><li key={item.label} className="break-words rounded-2xl bg-row px-4 py-3"><strong>{item.label}</strong><p>Old service: {item.old??'not known'}</p><p>Dial: {item.new??'not known'}</p>{item.better?<p className="font-semibold">{better[item.better]}</p>:null}</li>)}</ul>:null}
   <section><h3 className="font-semibold">What this cannot show</h3><ul className="mt-2 list-disc space-y-1 pl-5">{answer.not_compared.map(text=><li key={text} className="break-words">{text}</li>)}</ul></section>
   {answer.all.length?<section><h3 className="font-semibold">Every case ({answer.all.length})</h3><ul className="mt-2 space-y-3">{answer.all.map((item,index)=><li key={index} className="break-words rounded-2xl bg-row px-4 py-3"><strong>{time(item.at,answer.hostZone)} · {item.title}</strong><p>Old service: {item.old}</p><p>Dial: {item.new}</p>{item.note?<p>{item.note}</p>:null}{item.better?<p className="font-semibold">{better[item.better]}</p>:null}{item.mail.length?<p className="text-soft">Dial would have mailed the client: {item.mail.map(mail=>`${mail.what.toLowerCase()} ${time(mail.at,answer.hostZone)}`).join('; ')}</p>:null}</li>)}</ul></section>:null}
  </div>:null}
 </Card>;
}
