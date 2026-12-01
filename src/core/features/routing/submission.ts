import type { Context } from "hono";
import type { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { createId } from "../../shared/ids";
import { hashToken } from "../../platform/auth/tokens";
import type { FormRow, RoutingForm, StoredSubmission, SubmissionResult, submissionSchema } from "./types";

export function formRevision(form: FormRow, secret: string) {
  return hashToken(`routing-form:${form.id}:${form.updatedAt}:${form.configJson}`, secret);
}

/** Evaluate the same ordered rules before either door issues or consumes authority. */
export function routingAnswerDecision(config: RoutingForm, answers: Record<string, string>) {
  const invalid = config.questions.filter(question => question.required && (!Object.hasOwn(answers, question.key) || !answers[question.key]?.trim())).map(question => question.key);
  const keys = new Set(config.questions.map(question => question.key));
  invalid.push(...Object.keys(answers).filter(key => !keys.has(key) || (config.hosted && answers[key].length > 500)));
  const rule = config.rules.find(candidate => Object.hasOwn(answers, candidate.questionKey) && answers[candidate.questionKey] === candidate.equals);
  return { invalid, rule };
}

function inviteeResult(stored: StoredSubmission, answers?: Record<string, string>): SubmissionResult {
  if (!("bookingPath" in stored)) return stored;
  const { bookingMappings, ...result } = stored;
  if (!bookingMappings?.length || !answers) return result;
  // The receipt stores only the mapping. An exact capability replay supplies its own answers.
  const entries = bookingMappings.flatMap(({ questionKey, bookingKey }) =>
    Object.hasOwn(answers, questionKey) && answers[questionKey].trim() ? [[bookingKey, answers[questionKey]]] : []);
  return { ...result, bookingAnswers: Object.fromEntries(entries) };
}

/** The invitee and machine doors share the capability check and atomic submission. */
export async function submitRoutingForm(context: Context<AppEnvironment>, formId: string, input: z.infer<typeof submissionSchema>, includeBookingAnswers = false) {
  context.header("Cache-Control", "no-store");
  const prefill = includeBookingAnswers ? input.answers : undefined;
  const { routing: repository } = context.get("services");
  const form = await repository.get(formId);
  if (!form) return apiError(context, 404, "routing_form_not_found", "This routing form is not available.");
  const secret = context.get("runtime").SESSION_SECRET, hash = await hashToken(input.nonce, secret);
  const capability = await repository.capability(form.id, hash);
  if (!capability) return apiError(context, 404, "routing_capability_invalid", "This submission capability is not available.");
  if (capability.expiresAt <= new Date().toISOString()) return apiError(context, 410, "routing_capability_expired", "Open the form again to submit your answers.");
  const payloadHash = await hashToken(JSON.stringify(Object.entries(input.answers).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)), secret);
  if (capability.submissionId) {
    if (capability.payloadHash !== payloadHash) return apiError(context, 409, "routing_payload_mismatch", "This capability was already used with different answers.");
    const result = await repository.result(capability.submissionId);
    if (!result) throw new Error("routing_submission_missing");
    return context.json(inviteeResult(result, prefill));
  }
  const config = JSON.parse(form.configJson) as RoutingForm;
  // An unused hosted capability must name this revision, even for a form converted from legacy routing.
  // A successful claim replaces the revision with the answer hash.
  if ((config.hosted || capability.payloadHash) && capability.payloadHash !== await formRevision(form, secret)) {
    return apiError(context, 409, "routing_form_changed", "This form changed. Reload it before submitting.");
  }
  const { invalid, rule } = routingAnswerDecision(config, input.answers);
  if (invalid.length) return apiError(context, 400, "invalid_answers", "Check the named routing questions.", invalid);
  const submissionId = createId();
  let result: StoredSubmission = { submissionId, message: config.defaultMessage };
  if (rule) {
    const bookingMappings = config.hosted ? rule.bookingMappings : undefined;
    const target = await repository.target(rule.eventTypeId, rule.teamId, Boolean(config.hosted), bookingMappings);
    if (!target) {
      return apiError(context, 409, "routing_target_unavailable", "The selected booking destination is no longer available.");
    }
    result = { submissionId, eventTypeId: rule.eventTypeId, bookingPath: `/book/${target.handle}/${target.slug}`,
      ...(bookingMappings?.length ? { bookingMappings } : {}),
    };
  }
  const stored = await repository.submit(form, capability.id, payloadHash, rule, result, Boolean(config.hosted));
  if (stored) return context.json(inviteeResult(stored, prefill), 201);
  const current = await repository.capability(form.id, hash);
  if (current?.submissionId && current.payloadHash === payloadHash) {
    const replay = await repository.result(current.submissionId);
    if (replay) return context.json(inviteeResult(replay, prefill));
  }
  return apiError(context, 409, "routing_submission_conflict", "The form or its destination changed. Reload it before submitting.");
}
