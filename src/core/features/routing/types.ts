import { z } from "zod";
import { redirectConfigIssue, redirectUrlIssue } from "../event-types";
import { routingQuestionKeyPattern } from "./evaluation";

export const routingId = z.string().regex(/^[0-9A-Z]{26}$/);
export const routingToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const key = z.string().regex(new RegExp(`^${routingQuestionKeyPattern}$`, "u"));
const text = z.string().max(2000);
const message = text.trim().min(1);
const number = z.number().finite();
const question = z.object({ key, label: z.string().trim().min(1).max(160), required: z.boolean() }).strict();
const common = {
  title: z.string().trim().min(1).max(160),
  questions: z.array(question).min(1).max(30),
};
const bookingMapping = z.object({
  questionKey: key,
  bookingKey: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
}).strict();


const eventTarget = { eventTypeId: routingId, teamId: routingId.optional() };
const ruleId = z.string().min(1).max(80);
const legacyRule = z.object({ id: ruleId, questionKey: key, equals: text, ...eventTarget }).strict();

const condition = z.discriminatedUnion("operator", [
  z.object({ questionKey: key, operator: z.literal("equals"), value: text }).strict(),
  z.object({ questionKey: key, operator: z.literal("contains"), value: text.min(1) }).strict(),
  z.object({ questionKey: key, operator: z.literal("in"), values: z.array(text).min(1).max(30) }).strict(),
  z.object({ questionKey: key, operator: z.literal("greater_than"), value: number }).strict(),
  z.object({ questionKey: key, operator: z.literal("range"), min: number, max: number }).strict(),
]);
const group = z.object({ mode: z.enum(["all", "any"]), conditions: z.array(condition).min(1).max(20) }).strict();
const redirect = z.object({ url: z.string(), fields: z.array(z.string()) }).strict()
  .superRefine((value, context) => {
    const issue = redirectConfigIssue(value);
    if (issue) context.addIssue({ code: "custom", ...issue });
  });

const outcome = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("event"), ...eventTarget, postBookingRedirect: redirect.optional() }).strict(),
  z.object({ kind: z.literal("message"), message }).strict(),
  z.object({ kind: z.literal("url"), url: z.string().max(4096).refine(value => !redirectUrlIssue(value), "Enter an HTTPS URL without credentials or capability parameters.") }).strict(),
]);

const conditionalRule = z.object({
  id: ruleId,
  mode: z.enum(["all", "any"]),
  groups: z.array(group).min(1).max(10),
  outcome,
}).strict();

const conditionalForm = z.object({ ...common, rules: z.array(conditionalRule).max(50), fallback: outcome }).strict();
const legacyForm = z.object({ ...common, rules: z.array(legacyRule).max(50), defaultMessage: message }).strict();

const intakeForm = legacyForm.extend({
  rules: z.array(legacyRule.extend({ bookingMappings: z.array(bookingMapping).max(25).optional() })).max(50),
  hosted: z.object({ carryUtm: z.boolean() }).strict().optional(),
});
export const editorFormSchema = intakeForm.superRefine((form, context) => {
  const keys = new Set(form.questions.map(question => question.key));
  if (keys.size !== form.questions.length) context.addIssue({ code: "custom", path: ["questions"], message: "Question keys must be unique." });
  if (new Set(form.rules.map(rule => rule.id)).size !== form.rules.length) context.addIssue({ code: "custom", path: ["rules"], message: "Rule IDs must be unique." });
  form.rules.forEach((rule, index) => {
    const mappings = rule.bookingMappings ?? [];
    if (!keys.has(rule.questionKey)) context.addIssue({ code: "custom", path: ["rules", index, "questionKey"], message: "Choose a configured question." });
    if (form.hosted && rule.equals.length > 500) context.addIssue({ code: "custom", path: ["rules", index, "equals"], message: "Hosted questions accept up to 500 characters." });
    if (mappings.length && !form.hosted) context.addIssue({ code: "custom", path: ["rules", index, "bookingMappings"], message: "Publish a hosted form to map booking answers." });
    if (mappings.some(mapping => !keys.has(mapping.questionKey)) || new Set(mappings.map(mapping => mapping.bookingKey)).size !== mappings.length) {
      context.addIssue({ code: "custom", path: ["rules", index, "bookingMappings"], message: "Map each booking field once from a configured question." });
    }
  });
});
export const formSchema = z.union([conditionalForm, legacyForm]).superRefine((value, context) => {
  const keys = new Set(value.questions.map(entry => entry.key));
  if (keys.size !== value.questions.length) context.addIssue({ code: "custom", path: ["questions"], message: "Question keys must be unique." });
  if (new Set(value.rules.map(rule => rule.id)).size !== value.rules.length) context.addIssue({ code: "custom", path: ["rules"], message: "Rule IDs must be unique." });
  function checkKey(questionKey: string, path: (string | number)[]) {
    if (!keys.has(questionKey)) context.addIssue({ code: "custom", path: [...path, "questionKey"], message: "Choose a configured question." });
  }
  value.rules.forEach((rule, index) => {
    const path = ["rules", index];
    if ("questionKey" in rule) checkKey(rule.questionKey, path);
    else rule.groups.forEach((entry, groupIndex) => entry.conditions.forEach((test, conditionIndex) => {
      const conditionPath = [...path, "groups", groupIndex, "conditions", conditionIndex];
      checkKey(test.questionKey, conditionPath);
      if (test.operator === "range" && test.min > test.max) {
        context.addIssue({ code: "custom", path: [...conditionPath, "max"], message: "The maximum must be at least the minimum." });
      }
    }));
  });
});

const sourceLabel = z.string().trim().max(500).optional();
const answers = z.record(z.string().max(82), text).refine(value => Object.keys(value).length <= 30);
export const formParams = z.object({ id: routingId });
export const submissionSchema = z.object({ nonce: routingToken, answers, bookingHandoff: z.literal(true).optional(), trackConversion: z.literal(true).optional(), source: sourceLabel, utm_source: sourceLabel }).strict();
export const previewSchema = z.object({ form: formSchema, answers }).strict();

export const appFormSchema = z.union([formSchema, editorFormSchema]);
export const updateFormSchema = z.union([formSchema, z.object({ form: editorFormSchema, updatedAt: z.iso.datetime() }).strict()]);
export type IntakeForm = z.infer<typeof editorFormSchema>;
export type BookingMapping = z.infer<typeof bookingMapping>;
export type RoutingForm = z.infer<typeof formSchema> | IntakeForm;
export type ConditionalForm = z.infer<typeof conditionalForm>;
export type RoutingCondition = z.infer<typeof condition>;
export type RoutingGroup = z.infer<typeof group>;
export type RoutingOutcome = z.infer<typeof outcome>;
export type EventOutcome = Extract<RoutingOutcome, { kind: "event" }>;
export type FormRow = { id: string; title: string; hostId: string; configJson: string; createdAt: string; updatedAt: string };
export type SavedForm = RoutingForm & { id: string; hostId: string; createdAt: string; updatedAt: string };
export type PublishedForm = IntakeForm & Omit<FormRow, "configJson">;
export type HostedForm = Pick<IntakeForm, "title" | "questions"> & { id: string; carryUtm: boolean; revision: string };
export type FormPresentation = { id: string; title: string; questions: RoutingForm["questions"] };
export type ResolvedOutcome =
  | { eventTypeId: string; bookingPath: string }
  | { message: string }
  | { redirectUrl: string };
export type StoredSubmission = ResolvedOutcome & { submissionId: string; bookingMappings?: BookingMapping[] };
export type SubmissionResult = ResolvedOutcome & { submissionId: string; routeToken?: string; bookingConversion?: string; bookingAnswers?: Record<string, string> };
