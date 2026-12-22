import { useEffect, useState } from "react";
import { publicApi } from "../../../api/client";

type OpenPerson = { handle: string; name: string; title: string };

/** Everyone here whose own page can be booked now. Always empty where only one person has ever taken bookings. */
export function useOpenPeople(wanted: boolean) {
  const [people, setPeople] = useState<OpenPerson[]>([]);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    // The page already says what it can without this list, so a failed read leaves it as it is.
    publicApi.api.public.home.people.$get().then(async response => { if (response.ok) { const received = await response.json(); if (current) setPeople(received.people); } }, () => undefined);
    return () => { current = false; };
  }, [wanted]);
  return people;
}

export function OpenPeople({ people }: { people: OpenPerson[] }) {
  return <ul className="pb-open-people">{people.map(({ handle, name, title }) =>
    <li key={handle}><a className="pb-primary-link" href={`/book/${handle}`} target="_top">{name} <span aria-hidden="true">→</span></a><span>{title}</span></li>)}</ul>;
}
