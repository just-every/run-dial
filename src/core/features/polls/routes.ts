import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { validate } from "../../shared/validation";
import { apiError } from "../../shared/http";
import { operatorBookingDetailsSchema } from "../bookings";
import { pollInput, pollReminderInput } from "./types";
const id=z.string().regex(/^[0-9A-Z]{26}$/),params=z.object({id}),token=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const bookPollInput = z.object({ candidateId: id, details: operatorBookingDetailsSchema.strict().default({ answers: {} }) }).strict();
export const pollRoutes=new Hono<AppEnvironment>()
 .get("/api/app/polls",async c=>{c.header("Cache-Control","private, no-store");return c.json(await c.get("services").polls.repository.list());})
 .get("/api/app/polls/:id",validate("param",params),async c=>{c.header("Cache-Control","private, no-store");const result=await c.get("services").polls.host(c.req.valid("param").id);return result?c.json(result):apiError(c,404,"poll_unavailable","This poll is unavailable.");})
 .post("/api/app/polls",validate("json",pollInput),async c=>{c.header("Cache-Control","private, no-store");await c.get("services").operators.requireMutation(c.req.raw);const result=await c.get("services").polls.create(c.req.valid("json"));return result?c.json(result,201):apiError(c,409,"poll_refused","Choose distinct live times before expiry and unique participants. Polls require an unpriced, unapproved published event type.");})
 .post("/api/app/polls/:id/tally",validate("param",params),validate("json",z.object({show:z.boolean()}).strict()),async c=>{await c.get("services").operators.requireMutation(c.req.raw);const result=await c.get("services").polls.repository.settings(c.req.valid("param").id,c.req.valid("json").show);return result?c.json({updated:true}):apiError(c,404,"poll_unavailable","This poll is unavailable.");})
 .post("/api/app/polls/:id/reminders",validate("param",params),validate("json",pollReminderInput),async c=>{await c.get("services").operators.requireMutation(c.req.raw);c.header("Cache-Control","private, no-store");const result=await c.get("services").polls.repository.reminders.configure(c.req.valid("param").id,c.req.valid("json").offsetsMinutes);return result?c.json({updated:true}):apiError(c,409,"poll_reminders_refused","Configure future reminders before scheduling starts on an open poll. Scheduled reminders can only be disabled.");})
 .post("/api/app/polls/:id/book", validate("param", params), validate("json", bookPollInput), async c => {
   const services = c.get("services");
   const session = await services.operators.requireMutation(c.req.raw);
   c.header("Cache-Control", "private, no-store");
   const { candidateId, details } = c.req.valid("json");
   const result = await services.polls.book(c.req.valid("param").id, candidateId, session.operator.id, details);
   switch (result.kind) {
     case "created":
     case "replayed": return c.json({ bookingId: result.bookingId, candidateId: result.candidateId }, result.kind === "created" ? 201 : 200);
     case "not_found": return apiError(c, 404, "poll_candidate_not_found", "This poll or candidate time is unavailable.");
     case "closed": return apiError(c, 409, "poll_closed", "This poll is closed. Refresh to see its outcome.");
     case "no_participants": return apiError(c, 409, "poll_no_participants", "This poll has no participants to invite.");
     case "calendar_unavailable": return apiError(c, 503, "calendar_unavailable", "Dial could not check live calendar availability. Try again.");
     case "invalid_answers": return apiError(c, 409, "poll_booking_details_required", "Check the meeting location and fill in the required booking answers.");
     case "event_ineligible": return apiError(c, 409, "poll_event_ineligible", "This poll requires a published event type without payments or approval.");
     default: return apiError(c, 409, "poll_candidate_unavailable", "Dial could not book this time. It may no longer be available. Try another candidate.");
   }
 })
 .post("/api/app/polls/:id/close",validate("param",params),async c=>{await c.get("services").operators.requireMutation(c.req.raw);await c.get("services").polls.repository.close(c.req.valid("param").id);return c.json({closed:true});})
 .get("/api/public/polls/:id",validate("param",params),validate("query",z.object({token})),async c=>{c.header("Cache-Control","private, no-store");c.header("Referrer-Policy","no-referrer");const result=await c.get("services").polls.read(c.req.valid("param").id,c.req.valid("query").token);return result?c.json(result):apiError(c,404,"poll_unavailable","This poll link is unavailable.");})
 .post("/api/public/polls/:id/votes",validate("param",params),validate("json",z.object({token,votes:z.array(z.object({candidateId:z.string(),choice:z.enum(["yes","if_needed","no"])}).strict()).min(2).max(12)}).strict()),async c=>{c.header("Cache-Control","private, no-store");c.header("Referrer-Policy","no-referrer");const input=c.req.valid("json"),next=await c.get("services").polls.vote(c.req.valid("param").id,input.token,input.votes);return next?c.json({token:next}):apiError(c,404,"poll_unavailable","This poll link or one of its candidate times is unavailable.");});
