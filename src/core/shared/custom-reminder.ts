import { z } from "zod";
import { correspondenceVariables, invalidTemplateVariables, renderCorrespondenceTemplate, type CorrespondenceValues } from "./correspondence";

export const customReminderVariables = correspondenceVariables.filter(name => name !== "message");
export const customReminderDefault = {
  enabled: false,
  offsetMinutes: 15,
  subject: "Coming up: {event name}",
  text: "Hi {invitee first name},\n\nYour meeting with {host name} starts soon.\n\n{date and time}\n{location}",
};

function template(max: number, singleLine = false) {
  return z.string().trim().min(1).max(max).refine(value =>
    !invalidTemplateVariables(value).length && !value.includes("{message}") &&
    (!singleLine || !value.includes("{manage link}") && !Array.from(value).some(character => {
      const code = character.charCodeAt(0);
      return code < 32 || (code >= 127 && code <= 159);
    })), "Use the listed variables and keep the subject on one line.");
}

export const customReminderInput = z.object({
  enabled: z.boolean(),
  offsetMinutes: z.number().int().min(1).max(10_080),
  subject: template(200, true),
  text: template(8_000),
}).strict();

export const customReminderSnapshot = customReminderInput.pick({ subject: true, text: true }).extend({
  id: z.string().length(26),
  enabledAt: z.string(),
  scheduledAt: z.string(),
}).strict();

export type CustomReminderInput = z.infer<typeof customReminderInput>;

export function renderCustomReminder(template: Pick<CustomReminderInput, "subject" | "text">, values: CorrespondenceValues) {
  const subject = renderCorrespondenceTemplate(template.subject, values, [], true);
  const body = renderCorrespondenceTemplate(template.text, values, []);
  const manageUrl = values["manage link"];
  const text = body.includes(manageUrl) ? body : `${body}\n\nManage this booking: ${manageUrl}`;
  return { subject, text };
}
