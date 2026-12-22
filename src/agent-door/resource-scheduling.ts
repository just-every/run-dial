import { countsTowardDailyLimit } from "../../modules/agent-door/audit.ts";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { decide } from "../../modules/agent-door/policy/decide.ts";
import { policyRefusal, policyState } from "../../modules/agent-door/policy-store.ts";
import type { ClassAndFacts, ResourceContext, Runtime } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { pollId, pollReadFacts } from "./poll-tools";
import { nativeResource, recordCount, resourceText } from "./resource-definition";
import { checkSchedulingTarget } from "./scheduling-access";

// Both retained poll changes require the current poll detail read. A standard
// event scan cannot reserve sensitive usage, request approval or log a review.
async function canReadPollHistory(runtime: Runtime, ctx: ResourceContext, participants: number) {
  const state = await policyState(runtime);
  if (policyRefusal(runtime, state, ["sensitive"]) || !state.document) return false;
  const classes: ClassAndFacts[] = [{ class: "sensitive", facts: pollReadFacts(participants) }];
  if (countsTowardDailyLimit(runtime, state.document, ctx, classes)) return false;
  return decide({
    document: state.document, revision: state.revision, usageToday: () => 0,
    call: { seed: runtime.options.seed, specialist: ctx.agent.specialist ?? null, agent: ctx.agent.id, classes },
  }).result === "autonomous";
}

export function schedulingResources(services: AppServices, runtime: Runtime) {
  return [
    nativeResource("hosts", "Host profile", async id => {
      const first = await services.hostProfile.getProfile();
      const profile = first?.id === id ? first : await services.hostProfile.people.get(id);
      if (!profile) return null;
      return {
        id: profile.id, handle: profile.handle, name: resourceText(profile.name), title: resourceText(profile.title),
        biography: resourceText(profile.biography), timezone: profile.timezone,
        focusAreas: profile.focusAreas.map(area => ({ label: resourceText(area.label) })),
        socialProof: profile.socialProof.map(proof => ({ quote: resourceText(proof.quote), attribution: resourceText(proof.attribution) })),
        createdAt: profile.createdAt, updatedAt: profile.updatedAt,
      };
    }, record => ({ kind: record.biography ? "host-profile-with-biography" : "host-profile" })),
    nativeResource("event-types", "Event type", async id => {
      const event = await services.eventTypes.getEventType(id);
      if (!event) return null;
      return {
        id: event.id, slug: event.slug, title: resourceText(event.title), description: resourceText(event.description), status: event.status,
        durationMinutes: event.durationMinutes, durationOptionsMinutes: event.durationOptionsMinutes,
        locationType: event.locationType, locationLabel: resourceText(event.locationLabel), listed: event.listed,
        alternativeRequestsEnabled: event.alternativeRequestsEnabled, slotIncrementMinutes: event.slotIncrementMinutes,
        minimumNoticeMinutes: event.minimumNoticeMinutes, bookingHorizonDays: event.bookingHorizonDays,
        bookingHorizonMode: event.bookingHorizonMode, bookingStartDate: event.bookingStartDate, bookingEndDate: event.bookingEndDate,
        beforeBufferMinutes: event.beforeBufferMinutes, afterBufferMinutes: event.afterBufferMinutes,
        hostDayBookingLimit: event.hostDayBookingLimit, availability: event.availability,
        questions: event.questions.map(question => ({
          key: question.key, kind: question.kind, label: resourceText(question.label), required: question.required, private: question.private,
          options: question.options.map(option => ({ value: resourceText(option.value), label: resourceText(option.label) })),
        })),
        createdAt: event.createdAt, updatedAt: event.updatedAt,
      };
    }, record => ({ kind: record.status === "published" && record.listed ? "published-event-type" : "private-event-type" })),
    nativeResource("schedules", "Availability schedule", async id => {
      const schedule = await services.namedSchedules.get(id);
      return schedule ? { ...schedule, name: resourceText(schedule.name) } : null;
    }, record => ({ kind: recordCount(record.timeOff) ? "availability-with-time-off" : "availability-schedule" })),
    nativeResource("requests", "Alternative time request", async id => {
      const request = await services.availabilityRequests.getForOperator(id);
      return request ? {
        ...request, eventTitle: resourceText(request.eventTitle), inviteeName: resourceText(request.inviteeName),
        note: request.note ? resourceText(request.note) : null,
      } : null;
    }, record => ({ kind: record.note ? "invitee-request-with-note" : "invitee-request" })),
    nativeResource("polls", "Meeting poll", async (id, ctx) => {
      if (!pollId.safeParse(id).success) return null;
      try { await checkSchedulingTarget(ctx.db, "dial.polls.read", { id }); }
      catch (error) { if (error instanceof ToolRefusal) return null; throw error; }
      const poll = await services.polls.host(id);
      if (!poll || !await canReadPollHistory(runtime, ctx, poll.participants.length)) return null;
      return {
        id: poll.id, eventTypeId: poll.eventTypeId, title: resourceText(poll.title), state: poll.state,
        closesAt: poll.closesAt, showTally: Boolean(poll.showTally), candidates: poll.candidates,
        participants: poll.participants.map(person => ({
          id: person.id, name: resourceText(person.name), email: person.email, revision: person.revision, votes: person.votes,
        })),
      };
    }, record => pollReadFacts(recordCount(record.participants))),
  ];
}
