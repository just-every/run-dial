export const managedTemplateErrors = {
  managed_template_field_locked: "This field is locked by the managed event template.",
  managed_template_configuration_changed: "The template or a copy changed while saving. Reload and try again.",
  managed_template_question_in_use: "A managed copy uses a question in its emails, calendar invitation or redirect. Update the copy’s settings before changing that question.",
  managed_template_has_copies: "Remove the managed copies before deleting this template.",
  managed_template_payment_conflict: "An event’s prices or payment terms conflict with its durations or cancellation cut-off. Update its settings and try again.",
} as const;

type Code = keyof typeof managedTemplateErrors;
export class ManagedTemplateError extends Error {
  constructor(readonly code: Code, readonly field?: string) {
    super(managedTemplateErrors[code]);
  }
}
export function managedWriteConflict(error: unknown): ManagedTemplateError | undefined {
  for (let depth = 0; depth < 8 && error; depth++) {
    if (error instanceof ManagedTemplateError) return error;
    const code = (Object.keys(managedTemplateErrors) as Code[]).find(code => String(error).includes(code));
    if (code) return new ManagedTemplateError(code);
    error = error instanceof Error ? error.cause : undefined;
  }
}
