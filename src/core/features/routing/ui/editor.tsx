import { useRef, useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { useWorkspaceRead } from "../../../app/workspace-reads";
import { PageHeader, SectionHeading } from "../../../app/ui/page-header";
import { Button, Card, Input, noticeClassName, Select, textLinkClassName } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import type { EventTypeRecord } from "../../event-types";
import { conditionalForm, routingQuestionKeyPattern } from "../evaluation";
import type { ConditionalForm, ResolvedOutcome, SavedForm } from "../types";
import { readRoutingFormAnswers } from "./answers";
import { newRule, OutcomeFields, RuleFields, type EventChoice } from "./rule-fields";

const blank: ConditionalForm = {
  title: "",
  questions: [{ key: "question", label: "", required: true }],
  rules: [],
  fallback: { kind: "message", message: "Thank you for getting in touch." },
};
type Preview = ResolvedOutcome & { ruleId: string | null };

export function RoutingFormsPage() {
  const forms = useWorkspaceRead<{ forms: SavedForm[] }>("/api/app/routing-forms");
  const events = useWorkspaceRead<EventTypeRecord[]>("/api/app/event-types");
  return <div className="grid gap-7">
    <PageHeader title="Routing forms" description="Ask invitees questions and send them to the first matching destination." />
    {forms && events ? <RoutingEditor initial={forms.forms.filter(form => !("hosted" in form && form.hosted))} events={events.filter(event => event.status === "published")} />
      : <WorkspaceLoadState error="Routing forms or event types could not be loaded." />}
  </div>;
}

function RoutingEditor({ initial, events }: { initial: SavedForm[]; events: EventChoice[] }) {
  const [forms, setForms] = useState(initial);
  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState(blank);
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [answerVersion, setAnswerVersion] = useState(0);
  const editor = useRef<HTMLFormElement>(null), inFlight = useRef(false);

  function update(next: ConditionalForm) {
    setDraft(next);
    setPreview(undefined);
    setNotice("");
    setError("");
  }

  function selectForm(id: string) {
    setSelected(id);
    const form = forms.find(entry => entry.id === id);
    const { title, questions, rules, fallback } = form ? conditionalForm(form) : blank;
    update({ title, questions, rules, fallback });
    setAnswerVersion(value => value + 1);
  }

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { await action(); }
    catch { setError("The request could not be completed. Try again."); }
    finally { inFlight.current = false; setBusy(false); }
  }

  const endpoint = api.api.app["routing-forms"];

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => {
      const response = selected ? await endpoint[":id"].$put({ param: { id: selected }, json: draft }) : await endpoint.$post({ json: draft });
      if (!response.ok) { setError(await errorMessage(response)); return; }
      const saved = await response.json();
      setForms(previous => selected ? previous.map(form => form.id === saved.id ? saved : form) : [...previous, saved]);
      setSelected(saved.id);
      setNotice(selected ? "Changes saved." : "Form published.");
    });
  }

  async function tryAnswers(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor.current?.reportValidity()) return;
    const answers = readRoutingFormAnswers(event.currentTarget);
    await run(async () => {
      setPreview(undefined);
      const response = await endpoint.preview.$post({ json: { form: draft, answers } });
      if (!response.ok) { setError(await errorMessage(response)); return; }
      setPreview(await response.json());
    });
  }

  function updateQuestion(index: number, next: ConditionalForm["questions"][number]) {
    const previous = draft.questions[index].key;
    update({
      ...draft,
      questions: draft.questions.map((entry, i) => i === index ? next : entry),
      rules: previous === next.key ? draft.rules : draft.rules.map(rule => ({
        ...rule, groups: rule.groups.map(group => ({
          ...group, conditions: group.conditions.map(condition => condition.questionKey === previous ? { ...condition, questionKey: next.key } : condition),
        })),
      })),
    });
  }

  function addQuestion() {
    let index = draft.questions.length + 1;
    while (draft.questions.some(question => question.key === `question_${index}`)) index += 1;
    update({ ...draft, questions: [...draft.questions, { key: `question_${index}`, label: "", required: false }] });
  }

  const previewRule = draft.rules.findIndex(rule => rule.id === preview?.ruleId);
  const previewOutcome = draft.rules[previewRule]?.outcome ?? draft.fallback;
  return <>
    <Card className="flex flex-wrap items-end gap-4 p-5 sm:p-6">
      <div className="grid w-full max-w-md gap-1 text-sm font-semibold">
        <label htmlFor="routing-form-choice">Routing form</label>
        <Select id="routing-form-choice" value={selected} disabled={busy} onChange={event => selectForm(event.target.value)}>
          <option value="">New form</option>
          {forms.map(form => <option key={form.id} value={form.id}>{form.title}</option>)}
        </Select>
      </div>
      {selected ? <a className={textLinkClassName} href={`/routing/${selected}`} target="_blank" rel="noreferrer">Open public form</a> : null}
    </Card>
    <form ref={editor} onSubmit={save} className="grid gap-5">
      <fieldset disabled={busy} className="grid min-w-0 gap-5 border-0 p-0">
        <Card className="grid gap-4 p-5 sm:p-6">
          <SectionHeading title="Questions" />
          <label className="grid gap-1 text-sm font-semibold">Form title
            <Input required maxLength={160} value={draft.title} onChange={event => update({ ...draft, title: event.target.value })} />
          </label>
          <p id="routing-key-hint" className="text-sm text-soft">Use the same key as a booking question to prefill its answer. The keys name and email prefill invitee details.</p>
          <datalist id="booking-question-keys">
            <option value="name">Invitee name</option><option value="email">Invitee email</option>
            {Array.from(new Map(events.flatMap(event => event.questions.flatMap(question => question.key ? [[question.key, question.label] as const] : []))), ([key, label]) =>
              <option key={key} value={key}>{label}</option>)}
          </datalist>
          {draft.questions.map((question, index) => {
            const inUse = draft.rules.some(rule => rule.groups.some(group => group.conditions.some(condition => condition.questionKey === question.key)));
            return <fieldset key={index} className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-2">
              <legend className="px-2 text-sm font-bold">Question {index + 1}</legend>
              <label className="grid gap-1 text-sm font-semibold">Question label
                <Input required maxLength={160} value={question.label} onChange={event => updateQuestion(index, { ...question, label: event.target.value })} />
              </label>
              <label className="grid gap-1 text-sm font-semibold">Question key
                <Input required pattern={routingQuestionKeyPattern} maxLength={82} list="booking-question-keys" aria-describedby="routing-key-hint"
                  value={question.key} onChange={event => updateQuestion(index, { ...question, key: event.target.value })} />
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={question.required}
                onChange={event => updateQuestion(index, { ...question, required: event.target.checked })} /> Required</label>
              {draft.questions.length > 1 && !inUse ? <Button type="button" variant="quiet" className="justify-self-end"
                onClick={() => update({ ...draft, questions: draft.questions.filter((_, i) => i !== index) })}>Remove question {index + 1}</Button> : null}
            </fieldset>;
          })}
          <Button type="button" variant="secondary" className="justify-self-start" disabled={draft.questions.length === 30} onClick={addQuestion}>Add question</Button>
        </Card>
        <Card className="grid gap-4 p-5 sm:p-6">
          <SectionHeading title="Rules" description="Dial checks rules from top to bottom and uses the first match." />
          {draft.rules.map((rule, index) => <RuleFields key={rule.id} rule={rule} index={index} total={draft.rules.length} questions={draft.questions} events={events}
            onChange={next => update({ ...draft, rules: draft.rules.map((entry, i) => i === index ? next : entry) })}
            onRemove={() => update({ ...draft, rules: draft.rules.filter((_, i) => i !== index) })}
            onMove={offset => {
              const rules = draft.rules.slice();
              [rules[index], rules[index + offset]] = [rules[index + offset], rules[index]];
              update({ ...draft, rules });
            }} />)}
          <Button type="button" variant="secondary" className="justify-self-start" disabled={draft.rules.length === 50} onClick={() => update({ ...draft, rules: [...draft.rules, newRule(draft.questions[0].key)] })}>Add rule</Button>
        </Card>
        <Card className="grid gap-4 p-5 sm:p-6">
          <SectionHeading title="Fallback" description="Used when no rule matches." />
          <OutcomeFields value={draft.fallback} events={events} onChange={fallback => update({ ...draft, fallback })} />
        </Card>
      </fieldset>
    </form>
    <Card className="grid gap-4 p-5 sm:p-6">
      <SectionHeading title="Preview" description="Try sample answers against the current rules before publishing." />
      <form key={answerVersion} onSubmit={tryAnswers}>
        <fieldset disabled={busy} className="grid gap-3 border-0 p-0">
          {draft.questions.map((question, index) => <label key={index} className="grid gap-1 text-sm font-semibold">{question.label || `Question ${index + 1}`}
            <Input name={question.key} required={question.required} maxLength={2000} onChange={() => { setPreview(undefined); setError(""); }} />
          </label>)}
          <Button variant="secondary" className="justify-self-start">Test answers</Button>
        </fieldset>
      </form>
      {preview ? <div role="status" className={noticeClassName("success", "break-words")}>
        <strong>{previewRule >= 0 ? `Matched rule ${previewRule + 1}` : "Fallback"}</strong>
        <div>{"eventTypeId" in preview ? events.find(event => event.id === preview.eventTypeId)?.title ?? preview.bookingPath
          : "message" in preview ? preview.message : preview.redirectUrl}</div>
        {previewOutcome.kind === "event" && previewOutcome.postBookingRedirect ? <div>After booking, send invitees to {previewOutcome.postBookingRedirect.url}</div> : null}
      </div> : null}
    </Card>
    <div className="grid justify-items-start gap-3">
      <Button type="button" disabled={busy} onClick={() => editor.current?.requestSubmit()}>{selected ? "Save changes" : "Publish form"}</Button>
      {error ? <p role="alert" className={noticeClassName("error")}>{error}</p> : null}
      {notice ? <p role="status" className={noticeClassName("success")}>{notice}</p> : null}
    </div>
  </>;
}
