import { Button, Input, Select } from "../../../app/ui/primitives";
import type { RoutingForm } from "../types";

export type BookingDestination = {
  id: string;
  title: string;
  status: string;
  requestOnly?: boolean;
  questions: Array<{ key: string; label: string; kind: string }>;
};
type Rule = RoutingForm["rules"][number];
type Mapping = NonNullable<Rule["bookingMappings"]>[number];

export function RuleEditor({ rule, index, questions, events, onChange, onMove, onRemove }: {
  rule: Rule;
  index: number;
  questions: RoutingForm["questions"];
  events: BookingDestination[];
  onChange: (rule: Rule) => void;
  onMove: () => void;
  onRemove: () => void;
}) {
  const event = events.find(item => item.id === rule.eventTypeId);
  const fields = event?.questions.filter(item => item.kind === "text" || item.kind === "textarea") ?? [];
  const mappings = rule.bookingMappings ?? [];
  const title = (question: { label: string }, position: number) => question.label || `Question ${position + 1}`;

  function changeMapping(index: number, patch: Partial<Mapping>) {
    onChange({ ...rule, bookingMappings: mappings.map((mapping, position) => position === index ? { ...mapping, ...patch } : mapping) });
  }

  return <fieldset className="grid min-w-0 gap-3 rounded-2xl bg-row p-4">
    <legend className="px-1 font-semibold">Route {index + 1}</legend>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <label className="grid min-w-0 gap-1.5 font-semibold">When question
        <Select required value={rule.questionKey} onChange={event => onChange({ ...rule, questionKey: event.target.value })}>
          <option value="">Choose a question</option>
          {questions.map((item, position) => <option key={item.key} value={item.key}>{title(item, position)}</option>)}
        </Select>
      </label>
      <label className="grid min-w-0 gap-1.5 font-semibold">Exactly matches
        <Input required maxLength={500} value={rule.equals} onChange={event => onChange({ ...rule, equals: event.target.value })} />
      </label>
    </div>
    <label className="grid min-w-0 gap-1.5 font-semibold">Send to event
      <Select required value={event?.id ?? ""} onChange={change => onChange({ ...rule, eventTypeId: change.target.value, teamId: undefined, bookingMappings: [] })}>
        <option value="">Choose a published event</option>
        {events.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </Select>
    </label>
    {mappings.map((mapping, position) => <div key={position} className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
      <label className="grid min-w-0 gap-1.5 font-semibold">Copy answer from
        <Select required value={mapping.questionKey} onChange={event => changeMapping(position, { questionKey: event.target.value })}>
          <option value="">Choose an intake question</option>
          {questions.map((item, index) => <option key={item.key} value={item.key}>{title(item, index)}</option>)}
        </Select>
      </label>
      <label className="grid min-w-0 gap-1.5 font-semibold">Into booking question
        <Select required value={fields.some(field => field.key === mapping.bookingKey) ? mapping.bookingKey : ""}
          onChange={event => changeMapping(position, { bookingKey: event.target.value })}>
          <option value="">Choose a booking question</option>
          {fields.map(field => <option key={field.key} value={field.key} disabled={mappings.some((other, index) => index !== position && other.bookingKey === field.key)}>{field.label}</option>)}
        </Select>
      </label>
      <Button type="button" variant="quiet" className="self-end justify-self-start" aria-label={`Remove mapping ${position + 1}`}
        onClick={() => onChange({ ...rule, bookingMappings: mappings.filter((_, index) => index !== position) })}>Remove</Button>
    </div>)}
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      {fields.length ? <Button type="button" variant="secondary" disabled={mappings.length >= Math.min(25, fields.length)}
        onClick={() => onChange({ ...rule, bookingMappings: [...mappings, { questionKey: "", bookingKey: "" }] })}>Map an answer</Button> : null}
      <Button type="button" variant="quiet" disabled={index === 0} aria-label={`Move route ${index + 1} up`} onClick={onMove}>Move up</Button>
      <Button type="button" variant="quiet" aria-label={`Remove route ${index + 1}`} onClick={onRemove}>Remove route</Button>
    </div>
  </fieldset>;
}
