import type { AvailabilityService } from "../availability";
import type { BookingLinksService } from "../booking-links";
import { pollEventRequiresPayment, type BookingsService, type OperatorBookingDetails } from "../bookings";
import { foldEmail } from "../erasure";
import { PollsRepository } from "./repository";
import type { PollInput, Vote } from "./types";
export class PollsService {
 readonly repository:PollsRepository;
 constructor(private readonly db:D1Database, secret:string,origin:string,private readonly availability:AvailabilityService,private readonly links:BookingLinksService,private readonly bookings: Pick<BookingsService, "createForOperator">){this.repository=new PollsRepository(db,secret,origin);}
 async create(input:PollInput){
  input={...input,closesAt:new Date(input.closesAt).toISOString(),starts:input.starts.map(s=>new Date(s).toISOString())};
  if(input.closesAt<=new Date().toISOString()||new Set(input.starts).size!==input.starts.length||new Set(input.participants.map(p=>foldEmail(p.email))).size!==input.participants.length)return null;
  const slots=[];
  if(!await this.bookingEligible(input.eventTypeId))return null;
  for(const start of input.starts){const check=await this.availability.verifyOperatorSelection(input.eventTypeId,start,{overrideNoticeAndHorizon:false});if(check.kind!=="valid"||check.event.status!=="published")return null;
   slots.push({startAt:start,endAt:check.slot.endAt,occupiedStartAt:new Date(Date.parse(start)-check.event.beforeBufferMinutes*60000).toISOString(),occupiedEndAt:new Date(Date.parse(check.slot.endAt)+check.event.afterBufferMinutes*60000).toISOString()});
  }
  if(input.closesAt>=slots[0].startAt||slots.some(s=>s.startAt<=input.closesAt))return null;
  let holdLinkId:string|null=null;
  if(input.hold){const held=await this.links.create({eventTypeId:input.eventTypeId,kind:"single_use",expiresAt:input.closesAt,holdHours:Math.ceil((Date.parse(input.closesAt)-Date.now())/3600000)},slots);if(held.kind!=="created")return null;holdLinkId=held.id;}
  try{return await this.repository.create(input,slots,holdLinkId);}catch(error){if(holdLinkId)await this.links.revoke(holdLinkId);throw error;}
 }
 async book(pollId: string, candidateId: string, operatorId: string, details: OperatorBookingDetails) {
   const poll = await this.repository.get(pollId);
   if (!poll) return { kind: "not_found" as const };
   if (poll.state === "closed") return this.bookingOutcome(poll, candidateId);
   const [candidates, participants] = await Promise.all([this.repository.candidates(pollId), this.repository.participants(pollId)]);
   const candidate = candidates.find(row => row.id === candidateId);
   if (!candidate) return { kind: "not_found" as const };
   const primary = participants[0];
   if (!primary) return { kind: "no_participants" as const };
   if (!await this.bookingEligible(poll.eventTypeId)) return { kind: "event_ineligible" as const };

   const result = await this.bookings.createForOperator({
     operatorId, eventTypeId: poll.eventTypeId, startAt: candidate.startAt, inviteeTimezone: "UTC",
     name: primary.name, email: primary.email, ...details, overrideNoticeAndHorizon: false,
   }, { pollId, candidate, holdLinkId: poll.holdLinkId, participants });
   if (result.kind === "created") return { kind: "created" as const, bookingId: result.booking.id, candidateId };

   // An overlapping confirmation may have closed the poll while this request was checking availability.
   const latest = await this.repository.get(pollId);
   if (latest?.state === "closed") return this.bookingOutcome(latest, candidateId);
   if (result.kind === "calendar_unavailable" || result.kind === "invalid_answers") return { kind: result.kind };
   return { kind: "candidate_unavailable" as const };
 }

 private bookingOutcome(poll: { bookingId: string | null; bookedCandidateId: string | null }, candidateId: string) {
   if (poll.bookingId && poll.bookedCandidateId === candidateId) return { kind: "replayed" as const, bookingId: poll.bookingId, candidateId };
   return { kind: "closed" as const };
 }
 private async bookingEligible(eventTypeId: string) {
   return this.db.prepare(`SELECT 1 FROM event_types e WHERE e.id=? AND e.status='published' AND e.request_only=0
     AND e.approval_required=0 AND NOT (${pollEventRequiresPayment("e.id")})`).bind(eventTypeId).first();
 }
 async host(id:string){const poll=await this.repository.get(id);if(!poll)return null;const people=await this.repository.participants(id);return {...poll,candidates:await this.repository.candidates(id),participants:await Promise.all(people.map(async p=>({...p,votes:await this.repository.votes(p.id)})))};}
 async read(id:string,token:string){const poll=await this.repository.get(id),person=await this.repository.participant(id,token);if(!poll||!person)return null;return {id:poll.id,title:poll.title,closesAt:poll.closesAt,name:person.name,candidates:await this.repository.candidates(id),votes:await this.repository.votes(person.id),...(poll.showTally?{tally:await this.repository.tally(id)}:{})};}
 async vote(id:string,token:string,votes:Vote[]){const poll=await this.repository.get(id),person=await this.repository.participant(id,token);if(!poll||!person)return null;
  const candidates=await this.repository.candidates(id);if(votes.length!==candidates.length||new Set(votes.map(v=>v.candidateId)).size!==votes.length||votes.some(v=>!candidates.some(c=>c.id===v.candidateId)))return null;
  for(const candidate of candidates){const check=await this.availability.verifyOperatorSelection(poll.eventTypeId,candidate.startAt,{overrideNoticeAndHorizon:false},new Date(),undefined,undefined,undefined,poll.holdLinkId??undefined);if(check.kind!=="valid")return null;}
  try{return await this.repository.vote(poll,person,token,votes);}catch(error){if(error instanceof Error && /integer overflow/.test(error.message))return null;throw error;}
 }
}
