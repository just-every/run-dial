import { nameAndPhone, shownAddress } from "../../../shared/no-address";
import type { SameName } from "../desk-client";
import { startTime } from "./operator-time";

/** Two people can have one name. Without an address only the desk knows which one stands at it. */
export function SameNameChoice({ clients, timezone, choice, onChoose }: { clients: SameName[]; timezone: string; choice: string; onChoose(client: string): void }) {
  const option = (value: string, words: string) => <label key={value} className="flex min-h-11 items-start gap-3 text-sm"><input type="radio" name="same-name" required className="mt-0.5 h-[18px] w-[18px] shrink-0" checked={choice === value} onChange={() => onChoose(value)} /><span className="min-w-0 break-words">{words}</span></label>;
  return <fieldset className="grid gap-2 rounded-[14px] border border-gold-line bg-gold-wash p-3 sm:col-span-2"><legend className="px-1 text-sm font-[650]">Which client is this?</legend>
    {clients.map(({ client, name, phone, visits, lastVisit }) => option(client, `${nameAndPhone(name, phone)}, ${shownAddress(client)}, ${visits} visit${visits === 1 ? "" : "s"}, the last on ${startTime(lastVisit, timezone)}`))}
    {option("new", "Somebody new with the same name")}
  </fieldset>;
}
