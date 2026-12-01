/** Match hosted and preview input semantics for unanswered optional questions. */
export function readRoutingFormAnswers(form: HTMLFormElement) {
  return Object.fromEntries(Array.from(new FormData(form), ([key, value]) => [key, String(value)]).filter(([, value]) => value !== ""));
}
