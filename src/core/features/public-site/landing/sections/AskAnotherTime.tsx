import { RequestScene } from "../drawings/RequestScene";

export function AskAnotherTime() {
  return <section className="column" id="requests" aria-labelledby="requests-title">
    <h2 id="requests-title" className="stacked"><span>Let them ask</span> <span>for another time.</span></h2>
    <p className="column-lede">When none of the times work, invitees send you the dates and windows that suit them. For free one-on-one bookings, Dial can suggest up to three times. You choose which to hold and email on a private booking link.</p>
    <RequestScene />
  </section>;
}
