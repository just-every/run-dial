export type DetailsQuestion = { key: string; label: string; kind: string; required: boolean; options: Array<{ value: string; label: string }> };
export const questionErrorKey = (key: string) => `question:${key}`;
/** Puts what the server refused beside its field; `rest` holds what no field on the page shows. */
export function refusedDetails(issues: Array<{ field: string; message: string }>, questions: DetailsQuestion[]) {
  const errors: Record<string, string> = {}, rest: string[] = [];
  for (const { field, message } of issues) {
    const question = questions.find(item => field === `answers.${item.key}`);
    const shown = question ? questionErrorKey(question.key) : field === "locationId" || field === "locationInput" ? "location" : field === "name" || field === "email" ? field : undefined;
    if (shown) errors[shown] = message; else rest.push(message);
  }
  return { errors, rest };
}
export function detailsErrors(name: string, email: string, questions: DetailsQuestion[], answers: Record<string, string | string[]>) {
  const errors: Record<string, string> = {};
  if (!name.trim()) errors.name = "Enter your name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = "Enter a valid email address.";
  for (const question of questions) {
    const value = answers[question.key];
    if (question.kind === "multiple_choice" || question.kind === "checkbox") {
      if (question.required && (!Array.isArray(value) || !value.length)) errors[questionErrorKey(question.key)] = `Choose at least one option for ${question.label}.`;
    } else if (question.required && (typeof value !== "string" || !value.trim())) errors[questionErrorKey(question.key)] = `Complete ${question.label}.`;
  }
  return errors;
}
