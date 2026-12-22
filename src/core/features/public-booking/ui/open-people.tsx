import { useEffect, useState } from "react";
import { publicApi } from "../../../api/client";

type OpenPerson = { handle: string; name: string; title: string };
type Open = { people: OpenPerson[]; /** Whoever took bookings at this address and has left. */ left: string | null };

/** Everyone here whose own page can be booked now, and who left the page at this address. Always empty where only one person has ever taken bookings. */
export function useOpenPeople(wanted: boolean) {
  const [open, setOpen] = useState<Open>({ people: [], left: null });
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const closed = /^\/(?:book|embed)\/([a-z0-9-]{1,80})(?:\/|$)/.exec(window.location.pathname)?.[1];
    // The page already says what it can without this, so a failed read leaves it as it is.
    publicApi.api.public.home.people.$get({ query: { closed } }).then(async response => { if (response.ok) { const received = await response.json(); if (current) setOpen(received); } }, () => undefined);
    return () => { current = false; };
  }, [wanted]);
  return open;
}

export function OpenPeople({ people }: { people: OpenPerson[] }) {
  return <ul className="pb-open-people">{people.map(({ handle, name, title }) =>
    <li key={handle}><a className="pb-primary-link" href={`/book/${handle}`} target="_top">{name} <span aria-hidden="true">→</span></a><span>{title}</span></li>)}</ul>;
}
