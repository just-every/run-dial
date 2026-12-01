import { WeekScene } from "../drawings/WeekScene";

/** For the host: the final calendar check at confirmation, one booking per time, and the scheduling rules. */
export function CheckedForYou() {
  return <section className="split split--host" id="host" aria-labelledby="host-title">
    <WeekScene />
    <div className="split-copy">
      <h2 id="host-title" className="stacked"><span>For you:</span> <span>Checked at the moment it counts.</span></h2>
      <p className="section-lede">Dial rechecks availability at confirmation. If you connect a calendar, Dial checks its live busy times and pauses booking when it can’t read them. For calendar-free team bookings, Dial offers times from the host pool and assigns one available host using your round-robin settings.</p>
    </div>
  </section>;
}
