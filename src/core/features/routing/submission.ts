import type { Context } from "hono";
import type { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { createId } from "../../shared/ids";
import { deriveOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { resolveOutcome } from "./destinations";
import { eventOutcome, routingAnswerDecision } from "./evaluation";
import type { FormRow, RoutingForm, StoredSubmission, submissionSchema } from "./types";

export function formRevision(form: FormRow, secret: string) {
  return hashToken(`routing-form:${form.id}:${form.updatedAt}:${form.configJson}`, secret);
}

function inviteeResult(stored: StoredSubmission, answers?: Record<string, string>) {
  if (!("bookingPath" in stored)) return stored;
  const { bookingMappings, ...result } = stored;
  if (!bookingMappings?.length || !answers) return result;
  // The receipt stores only the mapping. An exact capability replay supplies its own answers.
  const entries = bookingMappings.flatMap(({ questionKey, bookingKey }) =>
    Object.hasOwn(answers, questionKey) && answers[questionKey].trim() ? [[bookingKey, answers[questionKey]]] : []);
  return { ...result, bookingAnswers: Object.fromEntries(entries) };
}

export const bookingHandoffLifetimeMs = 2 * 60 * 60_000;

const handoffToken = (nonce: string, secret: string) => deriveOpaqueToken(nonce, secret, "dial:routing:booking");

export function invalidAnswers(context: Context<AppEnvironment>, invalid: string[]) {
  return apiError(context, 400, "invalid_answers", "Complete the named routing questions.", invalid);
}

/** The invitee and machine doors share the capability check and atomic submission. */
export async function submitRoutingForm(context: Context<AppEnvironment>, formId: string, input: z.infer<typeof submissionSchema>, authorize?: (outcome: ReturnType<typeof routingAnswerDecision>["outcome"], config: RoutingForm) => Promise<boolean>, includeBookingAnswers = false) {
  context.header("Cache-Control", "no-store");
  const repository = context.get("services").routing, form = await repository.get(formId);
  if (!form) return apiError(context, 404, "routing_form_not_found", "This routing form is not available.");
  const secret = context.get("runtime").SESSION_SECRET, hash = await hashToken(input.nonce, secret);
  const capability = await repository.capability(form.id, hash);
  if (!capability) return apiError(context, 404, "routing_capability_invalid", "This submission capability is not available.");
  if (capability.expiresAt <= new Date().toISOString()) return apiError(context, 410, "routing_capability_expired", "Open the form again to submit your answers.");
  const orderedAnswers = Object.entries(input.answers).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const source = input.source || input.utm_source || null;
  const bookingConversion = includeBookingAnswers && input.trackConversion ? await deriveOpaqueToken(input.nonce, secret, "routing-booking-conversion") : undefined;
  const conversionHash = bookingConversion ? await hashToken(bookingConversion, secret) : null;
  const fingerprint = input.bookingHandoff || input.trackConversion || source !== null ? {
    answers: orderedAnswers,
    ...(input.bookingHandoff ? { bookingHandoff: true } : {}),
    ...(input.trackConversion ? { trackConversion: true } : {}),
    ...(source === null ? {} : { source }),
  } : orderedAnswers;
  const payloadHash = await hashToken(JSON.stringify(fingerprint), secret);

  async function reply(stored: StoredSubmission, withHandoff: boolean, storedHash: string | null, status: 200 | 201 = 200) {
    const result = inviteeResult(stored, includeBookingAnswers ? input.answers : undefined);
    return context.json({
      ...result,
      ...(withHandoff ? { routeToken: await handoffToken(input.nonce, secret) } : {}),
      ...(bookingConversion && storedHash === conversionHash ? { bookingConversion } : {}),
    }, status);
  }
  if (capability.submissionId) {
    if (capability.payloadHash !== payloadHash) return apiError(context, 409, "routing_payload_mismatch", "This capability was already used with different answers.");
    const result = await repository.result(capability.submissionId);
    if (!result) throw new Error("routing_submission_missing");
    return reply(result, Boolean(capability.bookingHandoffHash), capability.conversionHash);
  }

  const config = JSON.parse(form.configJson) as RoutingForm;
  const hosted = "hosted" in config && Boolean(config.hosted);
  if ((hosted || capability.payloadHash) && capability.payloadHash !== await formRevision(form, secret)) {
    return apiError(context, 409, "routing_form_changed", "This form changed. Reload it before submitting.");
  }
  const { invalid, ruleId, outcome } = routingAnswerDecision(config, input.answers);
  if (invalid.length) return invalidAnswers(context, invalid);
  if (authorize && !await authorize(outcome, config)) return apiError(context, 404, "not_found", "This routing target does not exist.");
  const rule = hosted && "defaultMessage" in config ? config.rules.find(candidate => candidate.id === ruleId) : undefined;
  const bookingMappings = rule && "bookingMappings" in rule ? rule.bookingMappings : undefined;
  const resolved = await resolveOutcome(repository, outcome, hosted, bookingMappings);
  if (!resolved) return apiError(context, 409, "routing_target_unavailable", "The selected booking destination is no longer available.");

  const event = eventOutcome(outcome);
  const handoff = event && (input.bookingHandoff || event.postBookingRedirect) ? {
    hash: await hashToken(await handoffToken(input.nonce, secret), secret),
    expiresAt: new Date(Date.now() + bookingHandoffLifetimeMs).toISOString(),
    redirect: event.postBookingRedirect,
  } : undefined;
  const result = { submissionId: createId(), ...resolved, ...(bookingMappings?.length ? { bookingMappings } : {}) };
  const storedHash = event ? conversionHash : null;
  const stored = await repository.submit({ form, capabilityId: capability.id, payloadHash, ruleId, event, result, bookable: hosted, handoff, source, conversionHash: storedHash });
  if (stored) return reply(stored, Boolean(handoff), storedHash, 201);

  const current = await repository.capability(form.id, hash);
  if (current?.submissionId && current.payloadHash === payloadHash) {
    const replay = await repository.result(current.submissionId);
    if (replay) return reply(replay, Boolean(current.bookingHandoffHash), current.conversionHash);
  }
  return apiError(context, 409, "routing_submission_conflict", "The submission changed or its destination is no longer available.");
}
