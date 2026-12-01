import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { Button, Input } from "../../../app/ui/primitives";
import { useHydrated } from "../../../app/use-hydrated";
import type { EventTypeRecord } from "../../event-types";
import { maxTeamHandleLength, teamHandlePattern } from "../handle";

export type TeamSettings = { id: string; name: string; handle: string | null; eventTypeIds: string[] };

export function TeamPageForm({ team, events, saving, setSaving, onSave }: {
  team?: TeamSettings;
  events: EventTypeRecord[];
  saving: boolean;
  setSaving: (saving: boolean) => void;
  onSave: (team: TeamSettings) => void;
}) {
  const hydrated = useHydrated();
  const [name, setName] = useState(team?.name ?? "");
  const [handle, setHandle] = useState(team?.handle ?? "");
  const [eventIds, setEventIds] = useState(team?.eventTypeIds ?? []);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true); setError("");
    try {
      const json = { name, handle: handle || null, eventTypeIds: eventIds };
      const response = team
        ? await api.api.app.teams[":id"].$put({ param: { id: team.id }, json })
        : await api.api.app.teams.$post({ json });
      if (!response.ok) { setError(await errorMessage(response)); return; }
      onSave(await response.json() as TeamSettings);
    } catch {
      setError("The team booking page could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return <form aria-labelledby="team-pages" onSubmit={event => void submit(event)} className="grid gap-4">
    <fieldset disabled={!hydrated || saving} className="grid gap-4">
      <div className="grid gap-2">
        <label htmlFor="team-page-name" className="text-sm font-semibold">Team name</label>
        <Input id="team-page-name" value={name} onChange={event => setName(event.target.value)} required maxLength={120} />
      </div>
      <div className="grid gap-2">
        <label htmlFor="team-page-handle" className="text-sm font-semibold">Public handle</label>
        <Input id="team-page-handle" value={handle} onChange={event => setHandle(event.target.value)} pattern={teamHandlePattern.source}
          maxLength={maxTeamHandleLength} autoCapitalize="none" spellCheck={false} aria-describedby="team-page-handle-help" />
        <p id="team-page-handle-help" className="text-sm text-soft">Use lowercase letters, numbers, and hyphens. Leave blank to keep the team page private.</p>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-semibold">Event types on this team</legend>
        <p className="text-sm text-soft">Only published, listed event types appear on the public page.</p>
        <p className="text-sm text-soft">Assignments also affect routing, webhooks, and API access scoped to this team.</p>
        {events.map(event => <label key={event.id} className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" checked={eventIds.includes(event.id)} onChange={change => {
            setEventIds(ids => change.target.checked ? [...ids, event.id] : ids.filter(id => id !== event.id));
          }} />
          <span>{event.title} <span className="text-soft">· {event.status === "published" ? event.listed ? "Listed" : "Unlisted" : event.status}</span></span>
        </label>)}
        {events.length === 0 ? <p className="text-sm text-soft">Create an event type to add it to this team.</p> : null}
      </fieldset>
      <div><Button type="submit">{saving ? "Saving…" : team ? "Save team" : "Create team"}</Button></div>
    </fieldset>
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
  </form>;
}
