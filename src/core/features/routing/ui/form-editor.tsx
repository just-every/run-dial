import { useState } from "react";
import { Button, Card, Input, Textarea, noticeClassName } from "../../../app/ui/primitives";
import type { PublishedForm, RoutingForm } from "../types";
import { RuleEditor, type BookingDestination } from "./rule-editor";

export type { BookingDestination } from "./rule-editor";
type Question = RoutingForm["questions"][number];
type Rule = RoutingForm["rules"][number];

const blank: RoutingForm = {
  title: "",
  questions: [{ key: "q_first", label: "", required: true }],
  rules: [],
  defaultMessage: "",
  hosted: { carryUtm: false },
};

export function FormEditor({ initial, events, onPublish }: {
  initial?: PublishedForm;
  events: BookingDestination[];
  onPublish: (form: RoutingForm) => Promise<void>;
}) {
  const [form, setForm] = useState<RoutingForm>(() => initial ? {
    title: initial.title, questions: initial.questions, rules: initial.rules, defaultMessage: initial.defaultMessage,
    hosted: initial.hosted ?? blank.hosted,
  } : blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const destinations = events.filter(event => event.status === "published" && !event.requestOnly);

  function changeQuestion(key: string, patch: Partial<Question>) {
    setForm(current => ({ ...current, questions: current.questions.map(question => question.key === key ? { ...question, ...patch } : question) }));
  }

  function removeQuestion(key: string) {
    setForm(current => ({
      ...current,
      questions: current.questions.filter(question => question.key !== key),
      rules: current.rules.map(rule => ({
        ...rule,
        questionKey: rule.questionKey === key ? "" : rule.questionKey,
        bookingMappings: rule.bookingMappings?.filter(mapping => mapping.questionKey !== key),
      })),
    }));
  }

  function changeRule(next: Rule) {
    setForm(current => ({ ...current, rules: current.rules.map(rule => rule.id === next.id ? next : rule) }));
  }

  async function publish() {
    setBusy(true);
    setError("");
    try { await onPublish(form); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The form could not be published."); }
    finally { setBusy(false); }
  }

  return <Card className="max-w-4xl p-5 sm:p-7">
    <form onSubmit={event => { event.preventDefault(); void publish(); }}>
      <fieldset disabled={busy} className="grid min-w-0 gap-6">
        <legend className="mb-4 text-xl font-bold">{initial ? "Edit form" : "New intake form"}</legend>
        <label className="grid gap-1.5 font-semibold">Form title
          <Input required maxLength={160} value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} />
        </label>
        <fieldset className="grid min-w-0 gap-3">
          <legend className="mb-2 font-bold">Questions</legend>
          {form.questions.map((question, index) => <div key={question.key} className="grid gap-3 rounded-2xl bg-row p-4">
            <label className="grid gap-1.5 font-semibold">Question {index + 1}
              <Input required maxLength={160} value={question.label} onChange={event => changeQuestion(question.key, { label: event.target.value })} />
            </label>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="inline-flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={question.required} onChange={event => changeQuestion(question.key, { required: event.target.checked })} /> Required
              </label>
              <Button type="button" variant="quiet" disabled={index === 0} aria-label={`Move question ${index + 1} up`}
                onClick={() => setForm({ ...form, questions: moveUp(form.questions, index) })}>Move up</Button>
              <Button type="button" variant="quiet" disabled={form.questions.length === 1} aria-label={`Remove question ${index + 1}`}
                onClick={() => removeQuestion(question.key)}>Remove</Button>
            </div>
          </div>)}
          <Button type="button" variant="secondary" className="justify-self-start" disabled={form.questions.length >= 30}
            onClick={() => setForm({ ...form, questions: [...form.questions, { key: `q_${crypto.randomUUID().replaceAll("-", "")}`, label: "", required: false }] })}>Add question</Button>
        </fieldset>
        <fieldset className="grid min-w-0 gap-3">
          <legend className="mb-2 font-bold">Routes</legend>
          <p className="text-sm text-soft">The first matching route wins.{destinations.length ? "" : " Publish an event that offers booking times to add a route."}</p>
          {form.rules.map((rule, index) => <RuleEditor key={rule.id} rule={rule} index={index}
            questions={form.questions} events={destinations} onChange={changeRule}
            onMove={() => setForm({ ...form, rules: moveUp(form.rules, index) })}
            onRemove={() => setForm({ ...form, rules: form.rules.filter(item => item.id !== rule.id) })} />)}
          <Button type="button" variant="secondary" className="justify-self-start" disabled={!destinations.length || form.rules.length >= 50}
            onClick={() => setForm({ ...form, rules: [...form.rules, { id: crypto.randomUUID(), questionKey: form.questions[0].key, equals: "", eventTypeId: "" }] })}>Add route</Button>
        </fieldset>
        <label className="grid gap-1.5 font-semibold">Message when no route matches
          <Textarea required maxLength={2000} value={form.defaultMessage} onChange={event => setForm({ ...form, defaultMessage: event.target.value })} />
        </label>
        <label className="inline-flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={form.hosted?.carryUtm ?? false} onChange={event => setForm({ ...form, hosted: { carryUtm: event.target.checked } })} /> Carry hidden UTM parameters into the booking
        </label>
        {error ? <p role="alert" className={noticeClassName("error")}>{error}</p> : null}
        <Button type="submit" className="justify-self-start">{busy ? "Publishing…" : initial?.hosted ? "Publish changes" : "Publish form"}</Button>
      </fieldset>
    </form>
  </Card>;
}

function moveUp<T>(items: T[], index: number) {
  const reordered = [...items];
  [reordered[index - 1], reordered[index]] = [reordered[index], reordered[index - 1]];
  return reordered;
}
