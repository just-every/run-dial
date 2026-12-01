import { useState, type FormEvent } from "react";
import { Button, Card, Input } from "../../../app/ui/primitives";
import { WeeklyHours } from "../../availability/client";
import type { CollectiveHost, CollectiveHostInput } from "../collective-input";

const officeHours = [1, 2, 3, 4, 5].map(weekday => ({ weekday, startMinute: 540, endMinute: 1020 }));

export function CollectiveHostEditor({ host, defaultZone, busy, onSave }: {
  host?: CollectiveHost;
  defaultZone: string;
  busy: boolean;
  onSave(input: CollectiveHostInput): Promise<boolean>;
}) {
  const [name, setName] = useState(host?.name ?? "");
  const [timezone, setTimezone] = useState(host?.timezone ?? defaultZone);
  const [windows, setWindows] = useState(host?.windows ?? officeHours);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await onSave({ name, timezone, windows }) && !host) {
      setName("");
      setTimezone(defaultZone);
      setWindows(officeHours);
    }
  }

  return <Card className="p-5">
    <form onSubmit={save}>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        <legend className="mb-3 text-lg font-bold">{host ? `Edit ${host.name}` : "Add a host"}</legend>
        <label className="grid gap-2 text-sm font-semibold">Host name<Input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
        <label className="grid gap-2 text-sm font-semibold">Time zone<Input required value={timezone} placeholder="America/New_York" onChange={event => setTimezone(event.target.value)} /></label>
        <WeeklyHours windows={windows} onChange={setWindows} label="Host weekly hours" />
        <Button className="justify-self-start" type="submit">{host ? "Save host" : "Add host"}</Button>
      </fieldset>
    </form>
  </Card>;
}
