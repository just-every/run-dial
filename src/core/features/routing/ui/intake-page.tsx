import { markRoutedBookingVisit } from "../../../shared/routing-handoff";
import { useRef, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { publicApi, type ApiError } from "../../../api/client";
import { useDocumentData } from "../../../app/document-data";
import { useHydrated } from "../../../app/use-hydrated";
import { PublicFooter, PublicHeader, PublicTheme, useBookingAnalytics, rememberRecoveryDraft, readLinkContext } from "../../public-booking";
import type { HostedForm, SubmissionResult } from "../types";

export function IntakePage() {
  const form = useDocumentData<HostedForm>();
  const search = useRouterState({ select: state => state.location.searchStr });
  if (!form) return null;
  return <IntakeForm key={form.revision} form={form} search={search} />;
}

function IntakeForm({ form, search }: { form: HostedForm; search: string }) {
  const hydrated = useHydrated();
  useBookingAnalytics(false, false, true);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(false);
  const [reload, setReload] = useState(false);
  const capability = useRef<string>(undefined);
  const completed = useRef<SubmissionResult>(undefined);
  const submitting = useRef(false);
  const door = publicApi.api.public.routing[":id"];
  const param = { id: form.id };

  async function submit() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setInvalid([]);
    try {
      let result = completed.current;
      if (!result) {
        if (!capability.current) {
          const response = await door.$get({ param });
          if (!response.ok) throw new Error("intake_capability_unavailable");
          const opened = await response.json();
          if (opened.revision !== form.revision) {
            setError("This form changed. Reload it before submitting.");
            setReload(true);
            return;
          }
          capability.current = opened.capability.nonce;
        }
        const source = form.carryUtm ? readLinkContext(search).attribution.utm_source : undefined;
        const response = await door.submit.$post({ param, json: { nonce: capability.current, answers, trackConversion: true, utm_source: source } });
        if (!response.ok) {
          if (response.status >= 500) throw new Error("intake_submission_unavailable");
          const failure = await response.json() as ApiError;
          setError(failure.error.message);
          setInvalid(failure.error.code === "invalid_answers" ? failure.error.details ?? [] : []);
          if (response.status === 429) { setRetry(true); return; }
          setRetry(false);
          if (response.status === 404 || response.status === 409 || response.status === 410) setReload(true);
          return;
        }
        result = await response.json();
        completed.current = result;
      }
      if ("message" in result) { setMessage(result.message); setAnswers({}); return; }
      if (!("bookingPath" in result)) throw new Error("invalid_booking_destination");
      const [, handle, slug] = /^\/book\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(result.bookingPath) ?? [];
      if (!handle || !slug) throw new Error("invalid_booking_destination");
      const context = readLinkContext(search);
      const query = new URLSearchParams(form.carryUtm ? { ...context.attribution, ...context.clickIds } : context.clickIds);
      if (result.bookingAnswers && Object.keys(result.bookingAnswers).length) {
        if (!rememberRecoveryDraft(handle, slug, { name: "", email: "", answers: result.bookingAnswers, intake: result.submissionId })) {
          setError("Allow session storage to carry your answers to the booking, then continue again.");
          setRetry(true);
          return;
        }
        query.set("intake", result.submissionId);
      }
      const fragment = markRoutedBookingVisit(result.bookingPath, result.bookingConversion);
      window.location.assign(result.bookingPath + (query.size ? `?${query}` : "") + fragment);
    } catch {
      setError("The submission result could not be received. Try again to continue with the same answers.");
      setRetry(true);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <PublicTheme>
    <PublicHeader />
    <main className="mx-auto my-8 w-full max-w-2xl px-4 sm:my-14">
      <section className="pb-request-form break-words">
        <h1>{form.title}</h1>
        {message ? <p role="status">{message}</p> : <form noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
          <fieldset className="pb-request-fields" disabled={!hydrated || busy || retry || reload}>
            <legend>Intake questions</legend>
            {form.questions.some(question => question.required) ? <p>Fields marked * are required.</p> : null}
            {form.questions.map(question => {
              const bad = invalid.includes(question.key), errorId = `intake-error-${question.key}`;
              return <label key={question.key}>
                <span className="pb-label-text">{question.label}{question.required ? <span aria-hidden="true"> *</span> : null}</span>
                <input name={question.key} aria-label={question.label} required={question.required} maxLength={500}
                  aria-invalid={bad || undefined} aria-describedby={bad ? errorId : undefined}
                  value={Object.hasOwn(answers, question.key) ? answers[question.key] : ""}
                  onChange={event => {
                    setAnswers({ ...answers, [question.key]: event.target.value });
                    setInvalid(invalid.filter(key => key !== question.key));
                  }} />
                {bad ? <span className="pb-field-error" id={errorId}>Answer “{question.label}” to continue.</span> : null}
              </label>;
            })}
          </fieldset>
          {error ? <p role="alert" className="pb-request-notice">{error}</p> : null}
          {reload ? <a className="pb-primary-button mt-5" href={`/intake/${form.id}${search}`}>Reload form</a> :
            <button className="pb-primary-button mt-5" disabled={!hydrated || busy}>{busy ? "Submitting…" : retry ? "Try again" : "Continue"}</button>}
        </form>}
      </section>
    </main>
    <PublicFooter />
  </PublicTheme>;
}
