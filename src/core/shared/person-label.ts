import type { PersonRef } from "./people-sql";

/** An event or booking with whose it is. The first person's carry no name, as everywhere on the owner's pages. */
export const withPerson = (title: string, person?: Pick<PersonRef, "name">) => person ? `${title} · ${person.name}` : title;
