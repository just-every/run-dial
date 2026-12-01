import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { api, type ApiError } from "../../../api/client";
import { useHydrated } from "../../../app/use-hydrated";
import { useRecordRead } from "../../../app/use-record-read";
import { useWorkspaceRead } from "../../../app/workspace-reads";
import { PageHeader } from "../../../app/ui/page-header";
import { Button, Card, Input, noticeClassName, textLinkClassName } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import type { CollectiveEvent, CollectiveHost } from "../collective-input";
import { CollectiveEventEditor, type CollectiveDraft, type Team } from "./collective-event-editor";
import { CollectiveHostEditor } from "./collective-host-editor";

export function TeamsPage() {
  const hydrated = useHydrated();
  const [revision, setRevision] = useState(0);
  const [name, setName] = useState("");
  const [editingHost, setEditingHost] = useState<string>();
  const [editingEvent, setEditingEvent] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; failed?: boolean }>();
  const teams = useRecordRead<{ teams: Team[] }>("/api/app/teams", revision);
  const assignments = useRecordRead<{ hosts: CollectiveHost[]; events: CollectiveEvent[] }>("/api/app/teams/collective", revision);
  const eventTypes = useRecordRead<CollectiveDraft[]>("/api/app/event-types", revision);
  const profile = useWorkspaceRead<{ handle: string; timezone: string }>("/api/app/profile");
  const refresh = () => setRevision(value => value + 1);
  const locked = !hydrated || busy;
  const host = assignments.data?.hosts.find(host => host.id === editingHost);

  async function mutate(request: () => Promise<Pick<Response, "ok" | "json">>, success: string) {
    setBusy(true);
    setNotice(undefined);
    try {
      const response = await request();
      if (!response.ok) {
        const result = await response.json().catch(() => undefined) as ApiError | undefined;
        const details = result?.error?.details?.join(", ").replaceAll("_", " ");
        throw new Error([result?.error?.message ?? "The change could not be saved.", details].filter(Boolean).join(" "));
      }
      setNotice({ text: success });
      refresh();
      return true;
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "The change could not be saved.", failed: true });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function createTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await mutate(() => api.api.app.teams.$post({ json: { name, eventTypeIds: [] } }), "Team created.")) setName("");
  }

  return <div className="grid max-w-4xl gap-7">
    <PageHeader title="Teams" description="Publish free collective events using each host’s weekly hours and time zone." />
    {notice ? <p role={notice.failed ? "alert" : "status"} className={noticeClassName(notice.failed ? "error" : "success")}>{notice.text}</p> : null}
    {!teams.data || !assignments.data || !eventTypes.data ? <WorkspaceLoadState error={teams.error ?? assignments.error ?? eventTypes.error} label="Loading teams…" onRetry={refresh} /> : <>
      <Card className="p-5">
        <form onSubmit={createTeam}>
          <fieldset disabled={locked} className="flex flex-wrap items-end gap-3">
            <legend className="mb-3 text-lg font-bold">Create a team</legend>
            <label className="grid gap-2 text-sm font-semibold">Team name<Input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
            <Button type="submit">Create team</Button>
          </fieldset>
        </form>
        {teams.data.teams.length ? <ul className="mt-4 grid gap-1 text-sm">{teams.data.teams.map(team => <li key={team.id}>{team.name}</li>)}</ul> : null}
      </Card>
      <section aria-label="Workspace hosts" className="grid gap-3">
        {assignments.data.hosts.length ? <ul className="grid gap-2">{assignments.data.hosts.map(person => <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-row px-4 py-2">
          <span><strong>{person.name}</strong> <span className="text-sm text-muted">{person.timezone}</span></span>
          <Button type="button" variant="secondary" disabled={locked} aria-pressed={editingHost === person.id} onClick={() => setEditingHost(editingHost === person.id ? undefined : person.id)}>Edit {person.name}</Button>
        </li>)}</ul> : null}
        <CollectiveHostEditor key={host?.id ?? "new"} host={host} defaultZone={profile?.timezone ?? "UTC"} busy={locked} onSave={input => host
          ? mutate(() => api.api.app.teams.collective.hosts[":hostId"].$put({ param: { hostId: host.id }, json: input }), "Host hours saved.")
          : mutate(() => api.api.app.teams.collective.hosts.$post({ json: input }), "Host added.")} />
      </section>
      <section aria-labelledby="collective-events-title" className="grid gap-3">
        <h2 id="collective-events-title" className="text-xl font-bold">Collective events</h2>
        <p className="text-sm text-muted">Start with a <Link to="/app/event-types/new" className={textLinkClassName}>free event draft</Link>. Add a team and at least two hosts, then assign the hosts and publish the event.</p>
        {assignments.data.events.map(configuration => {
          const event = eventTypes.data?.find(event => event.id === configuration.eventTypeId);
          if (!event) return null;
          const param = { teamId: configuration.teamId, eventId: event.id };
          return <div className="grid gap-2" key={event.id}>
            <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div><strong>{event.title}</strong><p className="text-sm text-muted">{teams.data?.teams.find(team => team.id === configuration.teamId)?.name} · {event.status}</p></div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="secondary" disabled={locked} aria-expanded={editingEvent === event.id} onClick={() => setEditingEvent(editingEvent === event.id ? undefined : event.id)}>Edit hosts</Button>
                {event.status === "published" ? profile && <Link to="/book/$handle/$slug" params={{ handle: profile.handle, slug: event.slug }} className={textLinkClassName}>Open booking page</Link>
                  : <Button type="button" disabled={locked} onClick={() => void mutate(() => api.api.app.teams[":teamId"].collective[":eventId"].publish.$post({ param }), "Collective event published.")}>Publish</Button>}
              </div>
            </Card>
            {editingEvent === event.id ? <CollectiveEventEditor hosts={assignments.data?.hosts ?? []} teams={[]} events={[]} configuration={configuration} busy={locked} onSave={(_team, _event, input) => mutate(() => api.api.app.teams[":teamId"].collective[":eventId"].$put({ param, json: input }), "Host assignment saved.")} /> : null}
          </div>;
        })}
        {teams.data.teams.length && assignments.data.hosts.length >= 2 ? <CollectiveEventEditor hosts={assignments.data.hosts} teams={teams.data.teams} events={eventTypes.data.filter(event => event.status === "draft" && !assignments.data?.events.some(configuration => configuration.eventTypeId === event.id))} busy={locked} onSave={(teamId, eventId, input) => mutate(() => api.api.app.teams[":teamId"].collective[":eventId"].$put({ param: { teamId, eventId }, json: input }), "Host assignment saved.")} /> : null}
      </section>
    </>}
  </div>;
}
