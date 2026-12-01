import { z } from "zod";

const id = z.string().regex(/^[0-9A-Z]{26}$/);
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/);
const bookingMapping = z.object({
  questionKey: key,
  bookingKey: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
}).strict();

export const formSchema = z.object({
  title: z.string().trim().min(1).max(160),
  questions: z.array(z.object({ key, label: z.string().trim().min(1).max(160), required: z.boolean() }).strict()).min(1).max(30),
  rules: z.array(z.object({
    id: z.string().min(1).max(80),
    questionKey: key,
    equals: z.string().max(2000),
    eventTypeId: id,
    teamId: id.optional(),
    bookingMappings: z.array(bookingMapping).max(25).optional(),
  }).strict()).max(50),
  defaultMessage: z.string().trim().min(1).max(2000),
  hosted: z.object({ carryUtm: z.boolean() }).strict().optional(),
}).strict().superRefine((form, context) => {
  const keys = new Set(form.questions.map(question => question.key));
  if (keys.size !== form.questions.length) context.addIssue({ code: "custom", path: ["questions"], message: "Question keys must be unique." });
  if (new Set(form.rules.map(rule => rule.id)).size !== form.rules.length) context.addIssue({ code: "custom", path: ["rules"], message: "Rule IDs must be unique." });
  form.rules.forEach((rule, index) => {
    if (!keys.has(rule.questionKey)) context.addIssue({ code: "custom", path: ["rules", index, "questionKey"], message: "Choose a configured question." });
    const mappings = rule.bookingMappings ?? [];
    if (mappings.some(mapping => !keys.has(mapping.questionKey)) || new Set(mappings.map(mapping => mapping.bookingKey)).size !== mappings.length) {
      context.addIssue({ code: "custom", path: ["rules", index, "bookingMappings"], message: "Map each booking field once from a configured question." });
    }
  });
});

export const formParams = z.object({ id });
export const updateFormSchema = z.object({ form: formSchema, updatedAt: z.iso.datetime() }).strict();
export const submissionSchema = z.object({
  nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  answers: z.record(z.string().max(64), z.string().max(2000)).refine(value => Object.keys(value).length <= 30),
}).strict();

export type RoutingForm = z.infer<typeof formSchema>;
export type FormRow = { id: string; title: string; hostId: string; configJson: string; createdAt: string; updatedAt: string };
export type PublishedForm = RoutingForm & Omit<FormRow, "configJson">;
export type HostedForm = Pick<RoutingForm, "title" | "questions"> & { id: string; carryUtm: boolean; revision: string };
type Matched = { submissionId: string; eventTypeId: string; bookingPath: string };
type Fallback = { submissionId: string; message: string };
export type StoredSubmission = (Matched & { bookingMappings?: RoutingForm["rules"][number]["bookingMappings"] }) | Fallback;
export type SubmissionResult = (Matched & { bookingAnswers?: Record<string, string> }) | Fallback;
