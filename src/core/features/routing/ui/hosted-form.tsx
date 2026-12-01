import { markRoutedBookingVisit } from "../../../shared/routing-handoff";
import { useRef, useState, type FormEvent } from "react";
import { publicApi, errorMessage } from "../../../api/client";
import { useDocumentData } from "../../../app/document-data";
import { useHydrated } from "../../../app/use-hydrated";
import { PublicHeader, PublicTheme, PublicFooter, PublicRecoveryPage, readLinkContext, safePostBookingRedirect } from "../../public-booking";
import { rememberRoutingAnswers } from "../booking-handoff";
import { readRoutingFormAnswers } from "./answers";
import type { FormPresentation } from "../types";

export function HostedRoutingForm({ id }: { id: string }) {
  const form = useDocumentData<FormPresentation>();
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const pending = useRef<{ serialized: string; nonce: string } | undefined>(undefined);
  if (form?.id !== id) return <PublicRecoveryPage kind="not-found" />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    const answers = readRoutingFormAnswers(event.currentTarget);
    const serialized = JSON.stringify(answers);
    setBusy(true);
    setError("");
    try {
      const door = publicApi.api.public.routing[":id"], param = { id };
      if (pending.current?.serialized !== serialized) {
        const preparation = await door.$get({ param });
        if (!preparation.ok) { setError(await errorMessage(preparation)); return; }
        pending.current = { serialized, nonce: (await preparation.json()).capability.nonce };
      }
      const { attribution, clickIds } = readLinkContext(window.location.search);
      const response = await door.submit.$post({ param, json: { nonce: pending.current.nonce, answers, bookingHandoff: true, trackConversion: true, utm_source: attribution.utm_source } });
      if (!response.ok) {
        if (response.status === 410) pending.current = undefined;
        const failure = await response.json();
        const labels = failure.error.details?.map(key => form?.questions.find(question => question.key === key)?.label ?? key);
        setError([failure.error.message, labels?.join(", ")].filter(Boolean).join(" "));
        return;
      }
      const result = await response.json();
      if ("bookingPath" in result) {
        const url = new URL(result.bookingPath, window.location.origin);
        // Keep only attribution from the original link. Answer text stays in this tab.
        url.search = new URLSearchParams({ ...attribution, ...clickIds }).toString();
        if ("routeToken" in result && result.routeToken) {
          rememberRoutingAnswers(result.routeToken, answers);
          url.searchParams.set("routing", result.routeToken);
        }
        url.hash = markRoutedBookingVisit(url.pathname, result.bookingConversion);
        window.location.assign(url);
      } else if ("redirectUrl" in result) {
        const url = safePostBookingRedirect(result.redirectUrl);
        if (url) window.location.assign(url);
        else setError("This destination is unavailable. Contact the host directly.");
      } else {
        setMessage(result.message);
      }
    } catch {
      setError("The form could not be submitted. Try again.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <PublicTheme>
    <PublicHeader />
    <main className="mx-auto w-full max-w-[680px] px-4 py-12 sm:px-6">
      <section className="pb-request-form">
        <h1>{form.title}</h1>
        {message ? <p role="status">{message}</p> : <form className="pb-detail-form" onSubmit={submit}>
          <fieldset disabled={!hydrated || busy} className="grid gap-4 border-0 p-0">
            {form.questions.map(question => <label key={question.key}>
              <span className="pb-label-text">{question.label}{question.required ? " *" : ""}</span>
              <input name={question.key} required={question.required} maxLength={2000} />
            </label>)}
            <button className="pb-primary-button">{busy ? "Submitting…" : "Continue"}</button>
          </fieldset>
          {error ? <p role="alert" className="pb-field-error">{error}</p> : null}
        </form>}
      </section>
    </main>
    <PublicFooter />
  </PublicTheme>;
}
