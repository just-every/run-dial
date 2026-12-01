import { useState } from "react";
import { buttonClassName } from "../../../app/ui/primitives";
import { operatorTimeRange } from "../../../shared/operator-format";
import { OperatorLocation, OperatorQuestion, type OperatorBookingDetails } from "../../bookings/client";
import { offeredLocations } from "../../event-types/client";
import type { EventTypeRecord } from "../../event-types";
import type { PollView, Vote } from "../types";

export function PollBookingForm({ poll, event, zone, disabled, onBook }: {
  poll: PollView;
  event?: EventTypeRecord;
  zone: string;
  disabled: boolean;
  onBook(input: { candidateId: string; details: OperatorBookingDetails }): void;
}) {
  const [candidateId, setCandidateId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [locationInput, setLocationInput] = useState("");
  const [answers, setAnswers] = useState<OperatorBookingDetails["answers"]>({});
  const count = (id: string, choice: Vote["choice"]) => poll.participants.filter(person =>
    person.votes.some(vote => vote.candidateId === id && vote.choice === choice)).length;
  const open = poll.state === "open";
  const primary = poll.participants[0];
  const locations = event ? offeredLocations(event) : [];
  const selectedLocation = locations.find(location => location.id === locationId) ?? locations[0];
  const bookingReady = Boolean(open && primary && event?.status === "published" && !event.requestOnly);
  const chooseLocation = locations.length > 1 || locations.some(location => location.type === "ask_invitee" || location.type === "invitee_phone");
  return <form className="grid gap-4" onSubmit={submit => {
    submit.preventDefault();
    if (!disabled && bookingReady && candidateId) onBook({ candidateId, details: {
      locationId: selectedLocation?.id, locationInput: locationInput || undefined, answers,
    } });
  }}>
    <fieldset className="grid min-w-0 gap-3" disabled={disabled || !bookingReady}>
      <legend className="mb-2 font-bold">{open ? "Choose a time to book" : "Candidate times"}</legend>
      {poll.candidates.map(candidate => {
        const time = operatorTimeRange(candidate.startAt, candidate.endAt, zone);
        return <div key={candidate.id} className="flex items-start gap-3 rounded-2xl bg-row px-4 py-3.5">
          {open ? <input type="radio" id={`poll-time-${candidate.id}`} className="mt-1" name="candidate" value={candidate.id}
            checked={candidateId === candidate.id} onChange={() => setCandidateId(candidate.id)} aria-describedby={`poll-count-${candidate.id}`} /> : null}
          <div>
            {open ? <label htmlFor={`poll-time-${candidate.id}`} className="font-semibold">{time}</label>
              : <strong className="font-semibold">{time}{candidate.id === poll.bookedCandidateId ? " · Booked" : ""}</strong>}
            <p id={`poll-count-${candidate.id}`} className="mt-1 text-sm text-soft">{count(candidate.id, "yes")} yes · {count(candidate.id, "if_needed")} if needed · {count(candidate.id, "no")} no</p>
          </div>
        </div>;
      })}
    </fieldset>
    {bookingReady && primary && event ? <>
      {chooseLocation || event.questions.length ? <fieldset className="grid gap-3" disabled={disabled}>
        <legend className="mb-2 font-bold">Booking details for {primary.name}</legend>
        {chooseLocation ? <OperatorLocation locations={locations} id={selectedLocation?.id ?? ""} value={locationInput}
          onChoose={id => { setLocationId(id); setLocationInput(""); }} onInput={setLocationInput} /> : null}
        {event.questions.map(question => {
          const key = question.key;
          return key ? <OperatorQuestion key={key} question={question} value={answers[key] ?? ""}
            onChange={value => setAnswers(current => ({ ...current, [key]: value }))} /> : null;
        })}
      </fieldset> : null}
      <div className="grid justify-items-start gap-2">
        <p className="text-sm text-muted">Confirming invites {poll.participants.length} {poll.participants.length === 1 ? "participant" : "participants"} and releases any other held times.</p>
        <p className="break-words text-sm text-muted">{primary.name} receives the private link to manage the booking.</p>
        <button type="submit" className={buttonClassName()} disabled={disabled || !candidateId}>Confirm booking</button>
      </div>
    </> : null}
  </form>;
}
