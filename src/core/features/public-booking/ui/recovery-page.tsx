import { Link, useRouterState } from "@tanstack/react-router";
import { MiniDial } from "../../../shared/drawing/MiniDial";
import { OpenPeople, useOpenPeople } from "./open-people";
import { PublicFooter, PublicHeader, PublicTheme } from "./public-shell";

/** Pages that only somebody with a booking opens. They are not led to book a second time. */
const ofABooking = /^\/(?:embed\/)?manage\/|^\/(?:book|embed)\/[^/]+\/[^/]+\/(?:confirmed|paid)\/?$/;

export function PublicRecoveryPage({ kind = "unavailable" }: { kind?: "unavailable" | "booking" | "not-found" }) {
  const booked = useRouterState({ select: state => ofABooking.test(state.location.pathname) });
  const copy = recoveryCopy[booked ? "booked" : kind], { people, left } = useOpenPeople(!booked);
  return <PublicTheme><PublicHeader /><main className="pb-recovery"><section><MiniDial state="off" className="mini-dial pb-recovery-mark" /><p className="pb-eyebrow">Dial</p><h1>{left ? `${left} no longer takes bookings here.` : people.length ? "Choose who to book with." : copy.title}</h1>{people.length
    ? <><p>{left ? "You can still book here with:" : "What you opened is no longer open for booking. You can book here with:"}</p><OpenPeople people={people} /></>
    : <><p>{copy.description}</p><Link className="pb-primary-link" to="/" reloadDocument>Return to the home page <span aria-hidden="true">→</span></Link></>}</section></main><PublicFooter /></PublicTheme>;
}

const recoveryCopy = {
  unavailable: { title: "This scheduling page is unavailable.", description: "It may have moved or is no longer open for booking." },
  booking: { title: "This booking step is unavailable.", description: "Open a current scheduling page to begin again." },
  booked: { title: "This booking step is unavailable.", description: "If you have a booking, do not book again. Use the newest email about it, or ask the host for a new link." },
  "not-found": { title: "We couldn’t find that page.", description: "Use the home page to find an available scheduling profile." },
};
