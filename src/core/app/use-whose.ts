import type { Owned } from "../shared/people-sql";
import { useRecordRead } from "./use-record-read";

/**
 * Whose event or booking a record is, once more than one person takes bookings here; undefined while one person does.
 * A record of the first person carries no name, so theirs comes from the profile.
 */
export function useWhose(...lists: Array<Owned[] | undefined>): (record: Owned) => string | undefined {
  const several = lists.some(list => list?.some(record => record?.person));
  const first = useRecordRead<{ name: string }>(several ? "/api/app/profile" : undefined).data?.name;
  return record => record?.person?.name ?? (several ? first : undefined);
}

/** "First visit · Declan Roche", or the title alone. */
export const titleOf = (title: string, whose: string | undefined) => whose ? `${title} · ${whose}` : title;
