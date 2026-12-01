import { Hono, type Context } from "hono";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { validate } from "../../shared/validation";
import { createOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { invalidDestination, resolveOutcome } from "./destinations";
import { routingAnswerDecision } from "./evaluation";
import { invalidAnswers, submitRoutingForm } from "./submission";
import { formParams, formSchema, previewSchema, submissionSchema, type RoutingForm } from "./types";

async function checkDestinations(context: Context<AppEnvironment>, form: RoutingForm) {
  const { routing, eventTypes } = context.get("services");
  const issue = await invalidDestination(form, routing, eventTypes);
  if (issue) return apiError(context, 400, "routing_target_unavailable", issue.message, [issue.path]);
}

export const routingRoutes = new Hono<AppEnvironment>()
  .get("/api/app/routing-forms", async context => {
    const { hostProfile, routing } = context.get("services");
    const profile = await hostProfile.getProfile();
    return context.json({ forms: profile ? await routing.list(profile.id) : [] });
  })
  .post("/api/app/routing-forms/preview", validate("json", previewSchema), async context => {
    context.set("inertMutation", true);
    context.header("Cache-Control", "no-store");
    const { form, answers } = context.req.valid("json");
    const { invalid, ruleId, outcome } = routingAnswerDecision(form, answers);
    if (invalid.length) return invalidAnswers(context, invalid);
    const problem = await checkDestinations(context, form);
    if (problem) return problem;
    const destination = await resolveOutcome(context.get("services").routing, outcome);
    if (!destination) return apiError(context, 409, "routing_target_unavailable", "The selected booking destination is no longer available.");
    return context.json({ ruleId, ...destination });
  })
  .post("/api/app/routing-forms", validate("json", formSchema), async context => {
    const { hostProfile, routing } = context.get("services");
    const profile = await hostProfile.getProfile();
    if (!profile) return apiError(context, 409, "profile_required", "Configure your host profile first.");
    const input = context.req.valid("json");
    const problem = await checkDestinations(context, input);
    if (problem) return problem;
    return context.json(await routing.create(input, profile.id), 201);
  })
  .put("/api/app/routing-forms/:id", validate("param", formParams), validate("json", formSchema), async context => {
    const { hostProfile, routing } = context.get("services");
    const [profile, form] = await Promise.all([hostProfile.getProfile(), routing.get(context.req.valid("param").id)]);
    if (!form || form.hostId !== profile?.id) return apiError(context, 404, "routing_form_not_found", "This routing form is not available.");
    const input = context.req.valid("json");
    const problem = await checkDestinations(context, input);
    if (problem) return problem;
    const saved = await routing.update(form.id, profile.id, input);
    return saved ? context.json(saved) : apiError(context, 404, "routing_form_not_found", "This routing form is not available.");
  })
  .get("/api/public/routing/:id", validate("param", formParams), async context => {
    const repository = context.get("services").routing, form = await repository.presentation(context.req.valid("param").id);
    if (!form) return apiError(context, 404, "routing_form_not_found", "This routing form is not available.");
    const nonce = createOpaqueToken(), expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    await repository.issue(form.id, await hashToken(nonce, context.get("runtime").SESSION_SECRET), expiresAt);
    context.header("Cache-Control", "no-store");
    return context.json({ ...form, capability: { nonce, expiresAt } });
  })
  .post("/api/public/routing/:id/submit", validate("param", formParams), validate("json", submissionSchema), async context =>
    submitRoutingForm(context, context.req.valid("param").id, context.req.valid("json")));
