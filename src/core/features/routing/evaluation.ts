import type { EventOutcome, RoutingCondition, RoutingForm, RoutingOutcome } from "./types";

export const routingQuestionKeyPattern = String.raw`(?:[a-zA-Z][a-zA-Z0-9_]{0,63}|q_[a-zA-Z0-9_\-]{10,80})`;

export function conditionalForm(form: RoutingForm) {
  if ("fallback" in form) return form;
  return {
    title: form.title,
    questions: form.questions,
    rules: form.rules.map(rule => ({
      id: rule.id,
      mode: "all" as const,
      groups: [{ mode: "all" as const, conditions: [{ questionKey: rule.questionKey, operator: "equals" as const, value: rule.equals }] }],
      outcome: { kind: "event" as const, eventTypeId: rule.eventTypeId, ...(rule.teamId ? { teamId: rule.teamId } : {}) },
    })),
    fallback: { kind: "message" as const, message: form.defaultMessage },
  };
}

type Answers = Record<string, string>;

function combines<T>(mode: "all" | "any", entries: T[], matches: (entry: T) => boolean) {
  return mode === "all" ? entries.every(matches) : entries.some(matches);
}

function conditionMatches(test: RoutingCondition, answers: Answers) {
  if (!Object.hasOwn(answers, test.questionKey)) return false;
  const answer = answers[test.questionKey];
  if (test.operator === "equals") return answer === test.value;
  if (test.operator === "contains") return answer.includes(test.value);
  if (test.operator === "in") return test.values.includes(answer);
  // Reject empty input, hexadecimal literals and partially numeric text.
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(answer.trim())) return false;
  const value = Number(answer);
  return Number.isFinite(value) && (test.operator === "greater_than" ? value > test.value : value >= test.min && value <= test.max);
}

export function routingAnswerDecision(config: RoutingForm, answers: Answers) {
  const form = conditionalForm(config);
  const invalid = form.questions.filter(question => question.required &&
    (!Object.hasOwn(answers, question.key) || !answers[question.key].trim())).map(question => question.key);
  const keys = new Set(form.questions.map(question => question.key));
  const hosted = "hosted" in config && Boolean(config.hosted);
  invalid.push(...Object.keys(answers).filter(key => !keys.has(key) || (hosted && answers[key].length > 500)));
  const rule = form.rules.find(candidate => combines(candidate.mode, candidate.groups, group =>
    combines(group.mode, group.conditions, test => conditionMatches(test, answers))));
  return { invalid, ruleId: rule?.id ?? null, outcome: rule?.outcome ?? form.fallback };
}

export function eventOutcome(outcome: RoutingOutcome): EventOutcome | undefined {
  return outcome.kind === "event" ? outcome : undefined;
}

export function configuredOutcomes(config: RoutingForm) {
  const form = conditionalForm(config);
  return [...form.rules.map(rule => ({ path: rule.id, outcome: rule.outcome })), { path: "fallback", outcome: form.fallback }];
}
