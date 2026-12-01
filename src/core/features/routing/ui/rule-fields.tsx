import { Button, Input, Select, Textarea } from "../../../app/ui/primitives";
import { RedirectFields } from "../../event-types/client";
import type { EventQuestionInput } from "../../event-types";
import type { ConditionalForm, RoutingCondition, RoutingGroup, RoutingOutcome } from "../types";

export type EventChoice = { id: string; title: string; questions: EventQuestionInput[] };
type Question = ConditionalForm["questions"][number];
type Rule = ConditionalForm["rules"][number];
const operators = {
  equals: "Equals", contains: "Contains", in: "Is in list", greater_than: "Is greater than", range: "Is in range",
};

function newCondition(questionKey: string, operator: RoutingCondition["operator"] = "equals"): RoutingCondition {
  if (operator === "in") return { operator, questionKey, values: [""] };
  if (operator === "greater_than") return { operator, questionKey, value: 0 };
  if (operator === "range") return { operator, questionKey, min: 0, max: 0 };
  return { operator, questionKey, value: "" };
}

function newGroup(questionKey: string): RoutingGroup {
  return { mode: "all", conditions: [newCondition(questionKey)] };
}

export function newRule(questionKey: string): Rule {
  return { id: crypto.randomUUID(), mode: "all", groups: [newGroup(questionKey)], outcome: { kind: "message", message: "" } };
}

export function OutcomeFields({ value, events, onChange }: { value: RoutingOutcome; events: EventChoice[]; onChange(value: RoutingOutcome): void }) {
  const event = value.kind === "event" ? events.find(entry => entry.id === value.eventTypeId) : undefined;
  return <div className="grid gap-3">
    <label className="grid gap-1 text-sm font-semibold">Destination
      <Select value={value.kind} onChange={event => {
        const kind = event.target.value;
        if (kind === "event") onChange({ kind, eventTypeId: events[0]?.id ?? "" });
        else if (kind === "url") onChange({ kind, url: "" });
        else onChange({ kind: "message", message: "" });
      }}>
        <option value="event">Published event</option>
        <option value="message">Custom message</option>
        <option value="url">HTTPS URL</option>
      </Select>
    </label>
    {value.kind === "event" ? <>
      <label className="grid gap-1 text-sm font-semibold">Event type
        <Select required value={event?.id ?? ""} onChange={event => onChange({ kind: "event", eventTypeId: event.target.value })}>
          <option value="" disabled>Choose a published event</option>
          {events.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
        </Select>
      </label>
      {event ? <RedirectFields compact questions={event.questions} value={value.postBookingRedirect}
        onChange={redirect => onChange({ ...value, postBookingRedirect: redirect ?? undefined })} /> : null}
    </> : value.kind === "message" ? <label className="grid gap-1 text-sm font-semibold">Message
      <Textarea required maxLength={2000} value={value.message} onChange={event => onChange({ kind: "message", message: event.target.value })} />
    </label> : <label className="grid gap-1 text-sm font-semibold">HTTPS destination URL
      <Input type="url" required maxLength={4096} pattern="https://.*" value={value.url} onChange={event => onChange({ kind: "url", url: event.target.value })} />
    </label>}
  </div>;
}

function MatchMode({ label, value, onChange }: { label: string; value: "all" | "any"; onChange(value: "all" | "any"): void }) {
  return <label className="grid gap-1 text-sm font-semibold">{label}
    <Select value={value} onChange={event => onChange(event.target.value === "all" ? "all" : "any")}>
      <option value="all">All (AND)</option><option value="any">Any (OR)</option>
    </Select>
  </label>;
}

function ConditionValue({ value, onChange }: { value: RoutingCondition; onChange(value: RoutingCondition): void }) {
  if (value.operator === "in") return <label className="grid gap-1 text-sm font-semibold">Values, one per line
    <Textarea required value={value.values.join("\n")} onChange={event => onChange({ ...value, values: event.target.value.split("\n") })} />
  </label>;
  if (value.operator === "range") return <div className="grid gap-3 sm:grid-cols-2">
    <label className="grid gap-1 text-sm font-semibold">Minimum (inclusive)
      <Input required type="number" step="any" value={Number.isFinite(value.min) ? value.min : ""} onChange={event => onChange({ ...value, min: event.target.valueAsNumber })} />
    </label>
    <label className="grid gap-1 text-sm font-semibold">Maximum (inclusive)
      <Input required type="number" step="any" min={Number.isFinite(value.min) ? value.min : undefined} value={Number.isFinite(value.max) ? value.max : ""} onChange={event => onChange({ ...value, max: event.target.valueAsNumber })} />
    </label>
  </div>;
  return <label className="grid gap-1 text-sm font-semibold">Value
    {value.operator === "greater_than" ? <Input type="number" step="any" required value={Number.isFinite(value.value) ? value.value : ""} onChange={event => onChange({ ...value, value: event.target.valueAsNumber })} />
      : <Input required={value.operator === "contains"} maxLength={2000} value={value.value} onChange={event => onChange({ ...value, value: event.target.value })} />}
  </label>;
}

function Conditions({ value, questions, onChange }: { value: RoutingGroup; questions: Question[]; onChange(value: RoutingGroup): void }) {
  return <div className="grid gap-4">
    <MatchMode label="Conditions to match" value={value.mode} onChange={mode => onChange({ ...value, mode })} />
    {value.conditions.map((condition, index) => {
      const update = (next: RoutingCondition) => onChange({ ...value, conditions: value.conditions.map((entry, i) => i === index ? next : entry) });
      return <div key={index} className="grid items-start gap-3 rounded-xl border border-line p-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold">Question
          <Select required value={condition.questionKey} onChange={event => update({ ...condition, questionKey: event.target.value })}>
            {questions.map(question => <option key={question.key} value={question.key}>{question.label || question.key}</option>)}
          </Select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">Comparison
          <Select value={condition.operator} onChange={event => update(newCondition(condition.questionKey, event.target.value as RoutingCondition["operator"]))}>
            {Object.entries(operators).map(([operator, label]) => <option key={operator} value={operator}>{label}</option>)}
          </Select>
        </label>
        <ConditionValue value={condition} onChange={update} />
        {value.conditions.length > 1 ? <Button variant="quiet" type="button" className="justify-self-end self-end" onClick={() => onChange({ ...value, conditions: value.conditions.filter((_, i) => i !== index) })}>Remove condition {index + 1}</Button> : null}
      </div>;
    })}
    <Button type="button" variant="secondary" className="justify-self-start" disabled={value.conditions.length === 20}
      onClick={() => onChange({ ...value, conditions: [...value.conditions, newCondition(questions[0].key)] })}>Add condition</Button>
  </div>;
}

export function RuleFields({ rule, index, total, questions, events, onChange, onMove, onRemove }: {
  rule: Rule; index: number; total: number; questions: Question[]; events: EventChoice[];
  onChange(rule: Rule): void; onMove(offset: number): void; onRemove(): void;
}) {
  return <fieldset className="grid gap-4 rounded-xl border border-line p-4">
    <legend className="px-2 font-bold">Rule {index + 1}</legend>
    <div className="flex flex-wrap gap-3">
      <Button type="button" variant="secondary" disabled={index === 0} onClick={() => onMove(-1)}>Move rule {index + 1} up</Button>
      <Button type="button" variant="secondary" disabled={index === total - 1} onClick={() => onMove(1)}>Move rule {index + 1} down</Button>
      <Button type="button" variant="quiet" onClick={onRemove}>Remove rule {index + 1}</Button>
    </div>
    <MatchMode label="Groups to match" value={rule.mode} onChange={mode => onChange({ ...rule, mode })} />
    {rule.groups.map((group, groupIndex) => <fieldset key={groupIndex} className="grid gap-3 rounded-xl border border-line p-3">
      <legend className="px-2 text-sm font-bold">Group {groupIndex + 1}</legend>
      <Conditions value={group} questions={questions} onChange={next => onChange({ ...rule, groups: rule.groups.map((entry, i) => i === groupIndex ? next : entry) })} />
      {rule.groups.length > 1 ? <Button type="button" variant="quiet" className="justify-self-start"
        onClick={() => onChange({ ...rule, groups: rule.groups.filter((_, i) => i !== groupIndex) })}>Remove group {groupIndex + 1}</Button> : null}
    </fieldset>)}
    <Button variant="secondary" type="button" className="justify-self-start" disabled={rule.groups.length === 10}
      onClick={() => onChange({ ...rule, groups: [...rule.groups, newGroup(questions[0].key)] })}>Add group</Button>
    <OutcomeFields value={rule.outcome} events={events} onChange={outcome => onChange({ ...rule, outcome })} />
  </fieldset>;
}
