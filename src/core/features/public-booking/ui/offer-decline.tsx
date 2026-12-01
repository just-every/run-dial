import { useState } from "react";
import { errorMessage, publicApi } from "../../../api/client";
import { useHydrated } from "../../../app/use-hydrated";

export function OfferDecline({ handle, slug, link, onDeclined }: {
  handle: string;
  slug: string;
  link: string;
  onDeclined(): void;
}) {
  const hydrated = useHydrated();
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function decline() {
    setSubmitting(true);
    setError("");
    try {
      const response = await publicApi.api.public.book[":handle"][":slug"].decline.$post({ param: { handle, slug }, json: { link } });
      if (!response.ok) throw new Error(await errorMessage(response));
      onDeclined();
    } catch (error) {
      setError(error instanceof Error ? error.message : "The offer could not be declined. Please retry.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!confirming) return <button type="button" className="pb-quiet-button" disabled={!hydrated} onClick={() => setConfirming(true)}>Decline offer</button>;
  return <section className="pb-request-notice" aria-label="Decline offer">
    <p>Declining releases any held times and lets the host know.</p>
    <div className="flex flex-wrap gap-3">
      <button type="button" className="pb-secondary-button" disabled={submitting} onClick={() => void decline()}>Confirm decline</button>
      <button type="button" className="pb-quiet-button" disabled={submitting} onClick={() => { setConfirming(false); setError(""); }}>Keep offer open</button>
    </div>
    {error ? <p role="alert">{error}</p> : null}
  </section>;
}
