import { Hono, type Context } from "hono";
import { formRevision, submitRoutingForm } from "./submission";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { validate } from "../../shared/validation";
import { createOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { formParams, formSchema, submissionSchema, updateFormSchema, type RoutingForm, type HostedForm } from "./types";

async function checkTargets(context: Context<AppEnvironment>, form: RoutingForm) {
  const { routing, eventTypes } = context.get("services");
  for (const rule of form.rules) {
    const target = await routing.target(rule.eventTypeId, rule.teamId);
    if (!target) return apiError(context, 400, "routing_target_unavailable", "Choose a published event belonging to the selected team.", [rule.id]);
    if (!form.hosted) continue;
    const event = await eventTypes.getEventType(rule.eventTypeId);
    if (!event || event.requestOnly) return apiError(context, 400, "routing_target_unavailable", "Choose a published event that offers booking times.", [rule.id]);
    if (rule.bookingMappings?.some(mapping => !event.questions.some(question =>
      question.key === mapping.bookingKey && (question.kind === "text" || question.kind === "textarea")
    ))) return apiError(context, 400, "routing_mapping_invalid", "Map answers to text questions on the selected event.", [rule.id]);
  }
}

function hostedConfig(form: { configJson: string } | null) {
  const config = form && JSON.parse(form.configJson) as RoutingForm;
  return config?.hosted ? { title: config.title, questions: config.questions, carryUtm: config.hosted.carryUtm } : undefined;
}

async function hostedDocument(context: Context<AppEnvironment>, available: boolean) {
  return context.get("services").spaSurface.serve(context.req.raw, available ? 200 : 404, { blockFraming: true });
}

export const routingRoutes = new Hono<AppEnvironment>()
  .get("/api/app/routing-forms", async context => {
    const { hostProfile, routing } = context.get("services");
    const profile = await hostProfile.getProfile();
    return context.json({ forms: profile ? await routing.list(profile.id) : [] });
  })
  .post("/api/app/routing-forms", validate("json", formSchema), async context => {
    const { hostProfile, routing } = context.get("services");
    const profile = await hostProfile.getProfile();
    if (!profile) return apiError(context, 409, "profile_required", "Configure your host profile first.");
    const input = context.req.valid("json");
    const refusal = await checkTargets(context, input);
    if (refusal) return refusal;
    return context.json(await routing.create(input, profile.id), 201);
  })
  .put("/api/app/routing-forms/:id", validate("param", formParams), validate("json", updateFormSchema), async context => {
    const { hostProfile, routing } = context.get("services");
    const { id } = context.req.valid("param");
    const [profile, current] = await Promise.all([hostProfile.getProfile(), routing.get(id)]);
    if (!profile || current?.hostId !== profile.id) return apiError(context, 404, "routing_form_not_found", "This routing form is not available.");
    const { form, updatedAt } = context.req.valid("json");
    const refusal = await checkTargets(context, form);
    if (refusal) return refusal;
    const saved = await routing.update(id, profile.id, updatedAt, form);
    return saved ? context.json(saved) : apiError(context, 409, "routing_form_changed", "This form changed. Reload the latest version before editing.");
  })
  .get("/intake/:id", async context => {
    const params = formParams.safeParse(context.req.param());
    const form = params.success ? await context.get("services").routing.get(params.data.id) : null;
    return hostedDocument(context, Boolean(hostedConfig(form)));
  })
  .get("/intake/*", context => hostedDocument(context, false))
  .get("/api/public/routing/:id/form", validate("param", formParams), async context => {
    context.header("Cache-Control", "no-store");
    const form = await context.get("services").routing.get(context.req.valid("param").id);
    const input = hostedConfig(form);
    if (!form || !input) return apiError(context, 404, "routing_form_not_found", "This routing form is not available.");
    return context.json({
      id: form.id, ...input,
      revision: await formRevision(form, context.get("runtime").SESSION_SECRET),
    } satisfies HostedForm);
  })
  .get("/api/public/routing/:id", validate("param", formParams), async context => {
    const repository = context.get("services").routing;
    const form = await repository.get(context.req.valid("param").id);
    if (!form) return apiError(context, 404, "routing_form_not_found", "This routing form is not available.");
    const input = JSON.parse(form.configJson) as RoutingForm;
    const nonce = createOpaqueToken(), expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    const secret = context.get("runtime").SESSION_SECRET;
    const revision = input.hosted ? await formRevision(form, secret) : undefined;
    await repository.issue(form.id, await hashToken(nonce, secret), expiresAt, revision);
    context.header("Cache-Control", "no-store");
    return context.json({ id: form.id, title: form.title, questions: input.questions, revision, capability: { nonce, expiresAt } });
  })
  .post("/api/public/routing/:id/submit", validate("param", formParams), validate("json", submissionSchema), async context => {
    return submitRoutingForm(context, context.req.valid("param").id, context.req.valid("json"));
  });
