import { z } from "zod";

const id = z.string().regex(/^[0-9A-Z]{26}$/);
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/);
const bookingMapping = z.object({
  questionKey: key,
  bookingKey: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
}).strict();

const ruleInput = z.object({
  id: z.string().min(1).max(80),
  questionKey: key,
  equals: z.string().max(2000),
  eventTypeId: id,
  teamId: id.optional(),
}).strict();

const formInput = z.object({
  title: z.string().trim().min(1).max(160),
  questions: z.array(z.object({ key, label: z.string().trim().min(1).max(160), required: z.boolean() }).strict()).min(1).max(30),
  rules: z.array(ruleInput).max(50),
  defaultMessage: z.string().trim().min(1).max(2000),
}).strict();

const editorFormInput = formInput.extend({
  rules: z.array(ruleInput.extend({ bookingMappings: z.array(bookingMapping).max(25).optional() })).max(50),
  hosted: z.object({ carryUtm: z.boolean() }).strict().optional(),
});

function validateForm(form: z.infer<typeof editorFormInput>, context: z.RefinementCtx) {
  const keys = new Set(form.questions.map(question => question.key));
  if (keys.size !== form.questions.length) context.addIssue({ code: "custom", path: ["questions"], message: "Question keys must be unique." });
  if (new Set(form.rules.map(rule => rule.id)).size !== form.rules.length) context.addIssue({ code: "custom", path: ["rules"], message: "Rule IDs must be unique." });
  form.rules.forEach((rule, index) => {
    if (!keys.has(rule.questionKey)) context.addIssue({ code: "custom", path: ["rules", index, "questionKey"], message: "Choose a configured question." });
    if (form.hosted && rule.equals.length > 500) context.addIssue({ code: "custom", path: ["rules", index, "equals"], message: "Hosted questions accept up to 500 characters." });
    const mappings = rule.bookingMappings ?? [];
    if (mappings.length && !form.hosted) context.addIssue({ code: "custom", path: ["rules", index, "bookingMappings"], message: "Publish a hosted form to map booking answers." });
    if (mappings.some(mapping => !keys.has(mapping.questionKey)) || new Set(mappings.map(mapping => mapping.bookingKey)).size !== mappings.length) {
      context.addIssue({ code: "custom", path: ["rules", index, "bookingMappings"], message: "Map each booking field once from a configured question." });
    }
  });
}

export const formSchema = formInput.superRefine(validateForm);
export const editorFormSchema = editorFormInput.superRefine(validateForm);
export const formParams = z.object({ id });
export const updateFormSchema = z.object({ form: editorFormSchema, updatedAt: z.iso.datetime() }).strict();
export const submissionSchema = z.object({
  nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  answers: z.record(z.string().max(64), z.string().max(2000)).refine(value => Object.keys(value).length <= 30),
}).strict();

export type RoutingForm = z.infer<typeof editorFormInput>;
export type FormRow = { id: string; title: string; hostId: string; configJson: string; createdAt: string; updatedAt: string };
export type PublishedForm = RoutingForm & Omit<FormRow, "configJson">;
export type HostedForm = Pick<RoutingForm, "title" | "questions"> & { id: string; carryUtm: boolean; revision: string };
type Matched = { submissionId: string; eventTypeId: string; bookingPath: string };
type Fallback = { submissionId: string; message: string };
export type StoredSubmission = (Matched & { bookingMappings?: RoutingForm["rules"][number]["bookingMappings"] }) | Fallback;
export type SubmissionResult = (Matched & { bookingAnswers?: Record<string, string> }) | Fallback;
