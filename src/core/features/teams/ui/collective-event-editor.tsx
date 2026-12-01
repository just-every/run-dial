import { useId, useState, type FormEvent } from "react";
import { Button, Card, Input, Select } from "../../../app/ui/primitives";
import type { EventTypeRecord } from "../../event-types";
import type { CollectiveEvent, CollectiveEventInput, CollectiveHost } from "../collective-input";

export type Team = { id: string; name: string };
export type CollectiveDraft = Pick<EventTypeRecord, "id" | "status" | "slug" | "title">;

export function CollectiveEventEditor({ hosts, teams, events, configuration, busy, onSave }: {
  hosts: CollectiveHost[];
  teams: Team[];
  events: CollectiveDraft[];
  configuration?: CollectiveEvent;
  busy: boolean;
  onSave(teamId: string, eventId: string, input: CollectiveEventInput): Promise<boolean>;
}) {
  const formId = useId();
  const [teamId, setTeam] = useState(configuration?.teamId ?? "");
  const [eventId, setEvent] = useState(configuration?.eventTypeId ?? "");
  const [requiredHostIds, setRequired] = useState(configuration?.requiredHostIds ?? []);
  const [optionalHostIds, setOptional] = useState(configuration?.optionalHostIds ?? []);
  const [minimumOptional, setMinimum] = useState(configuration?.minimumOptional ?? 0);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await onSave(teamId, eventId, { requiredHostIds, optionalHostIds, minimumOptional }) && !configuration) {
      setEvent("");
      setRequired([]);
      setOptional([]);
      setMinimum(0);
    }
  }

  function assign(id: string, role: string) {
    setRequired(current => role === "required" ? [...current, id] : current.filter(hostId => hostId !== id));
    setOptional(current => role === "optional" ? [...current, id] : current.filter(hostId => hostId !== id));
    if (optionalHostIds.includes(id) && role !== "optional") setMinimum(current => Math.min(current, optionalHostIds.length - 1));
  }

  return <Card className="p-5">
    <form onSubmit={save}>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        <legend className="mb-3 text-lg font-bold">{configuration ? "Edit host assignment" : "Set up a collective event"}</legend>
        {!configuration ? <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2 text-sm font-semibold">
            <label htmlFor={`${formId}-team`}>Team</label>
            <Select id={`${formId}-team`} required value={teamId} onChange={event => setTeam(event.target.value)}>
              <option value="">Choose a team</option>{teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
            </Select>
          </div>
          <div className="grid gap-2 text-sm font-semibold">
            <label htmlFor={`${formId}-event`}>Event draft</label>
            <Select id={`${formId}-event`} required value={eventId} onChange={event => setEvent(event.target.value)}>
              <option value="">Choose a draft</option>{events.map(event => <option key={event.id} value={event.id}>{event.title}</option>)}
            </Select>
          </div>
        </div> : null}
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-semibold">Host participation</legend>
          {hosts.map(host => <div key={host.id} className="grid gap-1 sm:grid-cols-[1fr_auto] sm:items-center">
            <label htmlFor={`${formId}-${host.id}`}>{host.name} <span className="text-sm text-muted">({host.timezone})</span></label>
            <Select id={`${formId}-${host.id}`} value={requiredHostIds.includes(host.id) ? "required" : optionalHostIds.includes(host.id) ? "optional" : ""} onChange={event => assign(host.id, event.target.value)}>
              <option value="">Excluded</option><option value="required">Required</option><option value="optional">Optional</option>
            </Select>
          </div>)}
        </fieldset>
        <label className="grid max-w-fit gap-2 text-sm font-semibold">Minimum optional hosts<Input required type="number" min={0} max={optionalHostIds.length} value={minimumOptional} onChange={event => setMinimum(Number(event.target.value))} /></label>
        <Button className="justify-self-start" type="submit" disabled={!requiredHostIds.length || requiredHostIds.length + minimumOptional < 2}>Save host assignment</Button>
      </fieldset>
    </form>
  </Card>;
}
