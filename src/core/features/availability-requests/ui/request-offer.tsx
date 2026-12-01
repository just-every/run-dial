import { useState } from "react";
import { api, errorMessage } from "../../../api/client";
import { Button, noticeClassName } from "../../../app/ui/primitives";
import { operatorTimestamp } from "../../../shared/operator-format";

type RequestOfferReview = {
  holdHours: number;
  activeUntil: string | null;
  slots: Array<{ startAt: string; endAt: string; outsidePublishedHours: boolean; hostLabel: string; inviteeLabel: string }>;
};

export function RequestOffer({ id, disabled, hostTimezone, inviteeTimezone }: {
  id: string; disabled: boolean; hostTimezone: string; inviteeTimezone: string;
}) {
  const [review, setReview] = useState<RequestOfferReview>();
  const [selected, setSelected] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [queued, setQueued] = useState(false);
  const route = api.api.app["availability-requests"][":id"].offer;

  async function refresh() {
    if (working) return;
    setWorking(true);
    setError("");
    setReview(undefined);
    setSelected([]);
    setQueued(false);
    try {
      const response = await route.$get({ param: { id } });
      if (!response.ok) { setError(await errorMessage(response)); return; }
      setReview(await response.json() as RequestOfferReview);
    } catch {
      setError("Suggestions could not be loaded. Try again.");
    } finally {
      setWorking(false);
    }
  }

  async function send() {
    if (working || !review || !selected.length) return;
    setWorking(true);
    setError("");
    const times = review.slots.filter(slot => selected.includes(slot.startAt))
      .map(({ startAt, endAt, outsidePublishedHours }) => ({ startAt, endAt, outsidePublishedHours }));
    try {
      const response = await route.$post({ param: { id }, json: { times } });
      if (!response.ok) { setError(await errorMessage(response)); return; }
      const { expiresAt } = await response.json() as { expiresAt: string };
      setSelected([]);
      setReview({ ...review, activeUntil: expiresAt, slots: [] });
      setQueued(true);
    } catch {
      setError("Delivery could not be confirmed. Refresh suggestions to check whether an offer was queued.");
    } finally {
      setWorking(false);
    }
  }

  return <section className="mt-6 grid gap-3" aria-labelledby="request-offer-title">
    <h2 id="request-offer-title" className="text-lg font-bold text-ink">Offer times</h2>
    <div><Button type="button" variant="secondary" disabled={disabled || working} onClick={() => void refresh()}>
      {working && !review ? "Checking calendar…" : review ? "Refresh suggestions" : "Suggest times"}
    </Button></div>
    {error ? <p role="alert" className={noticeClassName("error")}>{error}</p> : null}
    {review?.activeUntil ? <p role="status" className="text-sm text-soft">
      {queued ? "Offer email queued. " : "This request has an active offer. "}
      The offer expires {operatorTimestamp(review.activeUntil, hostTimezone)}.
    </p> : null}
    {review && !review.activeUntil && !review.slots.length ? <p role="status" className="text-sm text-soft">No feasible times are available in the requested windows.</p> : null}
    {review && review.slots.length > 0 ? <>
      <fieldset disabled={disabled || working} className="grid gap-2">
        <legend className="mb-2 text-sm text-soft">Choose which times to email. Dial holds the selected times for up to {review.holdHours} hours.</legend>
        {review.slots.map(slot => <label key={slot.startAt} className="flex items-start gap-3 rounded-2xl bg-row px-4 py-3 text-sm">
          <input className="mt-1" type="checkbox" checked={selected.includes(slot.startAt)} onChange={event => {
            const checked = event.target.checked;
            setSelected(current => checked ? [...current, slot.startAt] : current.filter(start => start !== slot.startAt));
          }} />
          <span>
            <strong className="block text-ink">{slot.hostLabel}</strong>
            {inviteeTimezone !== hostTimezone ? <span className="block text-muted">Invitee time · {slot.inviteeLabel}</span> : null}
            {slot.outsidePublishedHours ? <span className="block font-semibold text-ink">Outside published hours</span> : null}
          </span>
        </label>)}
      </fieldset>
      <div><Button type="button" disabled={disabled || working || !selected.length} onClick={() => void send()}>
        {working ? "Queuing offer…" : "Approve and email selected times"}
      </Button></div>
    </> : null}
  </section>;
}
