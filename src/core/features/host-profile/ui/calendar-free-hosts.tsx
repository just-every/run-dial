import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { useHydrated } from "../../../app/use-hydrated";
import { useWorkspaceRead } from "../../../app/workspace-reads";
import { SectionHeading } from "../../../app/ui/page-header";
import { Button, Card, Input, Textarea, textLinkClassName } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import { TimezonePicker } from "../../../shared/timezone-picker";
import { WeeklyHours } from "../../availability/ui/weekly-hours";
import { hostSetupChanged } from "../../host-setup";
import type { CalendarFreeHost, CalendarFreeHostInput } from "../calendar-free-hosts";

export function useCalendarFreeHosts(enabled = true) {
  const initial = useWorkspaceRead<CalendarFreeHost[]>("/api/app/calendar-free-hosts");
  const [hosts, setHosts] = useState(initial);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    try {
      const response = await api.api.app["calendar-free-hosts"].$get();
      if (!response.ok) throw new Error(await errorMessage(response));
      setHosts(await response.json());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Hosts could not be loaded.");
    }
  }, []);
  useEffect(() => { if (enabled) void load(); }, [enabled, load]);
  return { hosts, error, load };
}

export function CalendarFreeHostsCard() {
  const { hosts, error, load } = useCalendarFreeHosts();
  const [editing, setEditing] = useState<string>();
  const [notice, setNotice] = useState("");
  const hydrated = useHydrated();
  const host = hosts?.find(item => item.id === editing);
  return <Card id="booking-hosts" className="min-w-0 p-5 sm:p-6 xl:col-span-2">
    <SectionHeading title="Booking hosts" icon="calendar" />
    <p className="mt-2 text-sm text-soft">Add a calendar-free host with their own public page and weekly hours. Choose the host when you create an event type.</p>
    {error || !hosts ? <WorkspaceLoadState error={error} label="Loading booking hosts…" onRetry={load} /> : null}
    {hosts?.length ? <ul className="my-4 grid gap-2">
      {hosts.map(item => <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line pb-2 text-sm">
        <span className="font-semibold">{item.name}</span> <span className="text-soft">{item.timezone}</span>
        <a className={textLinkClassName} href={`/book/${item.handle}`}>Public page</a>
        <Button type="button" variant="quiet" disabled={!hydrated} aria-label={`Edit ${item.name}`} onClick={() => { setNotice(""); setEditing(item.id); }}>Edit</Button>
      </li>)}
    </ul> : null}
    {notice ? <p className="mt-3 text-sm text-soft" role="status">{notice}</p> : null}
    {editing ? <HostForm key={editing} host={host} onCancel={() => setEditing(undefined)} onSaved={async name => {
      setEditing(undefined);
      setNotice(`${name}’s host profile and hours were saved.`);
      hostSetupChanged();
      await load();
    }} /> : <Button className="mt-4" type="button" disabled={!hydrated || !hosts} onClick={() => { setNotice(""); setEditing("new"); }}>Add booking host</Button>}
  </Card>;
}

function HostForm({ host, onCancel, onSaved }: { host?: CalendarFreeHost; onCancel(): void; onSaved(name: string): Promise<void> }) {
  const [timezone, setTimezone] = useState(host?.timezone ?? "UTC");
  const [windows, setWindows] = useState(host?.windows ?? [1, 2, 3, 4, 5].map(weekday => ({ weekday, startMinute: 540, endMinute: 1020 })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const input: CalendarFreeHostInput = {
      name: String(form.get("name")).trim(),
      handle: String(form.get("handle")).trim(),
      title: String(form.get("title")).trim(),
      biography: String(form.get("biography")).trim(),
      timezone,
      windows,
    };
    try {
      const route = api.api.app["calendar-free-hosts"];
      const response = host
        ? await route[":id"].$put({ param: { id: host.id }, json: input })
        : await route.$post({ json: input });
      if (!response.ok) throw new Error(await errorMessage(response));
      await onSaved(input.name);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The booking host could not be saved.");
    } finally { setSaving(false); }
  }
  return <form className="mt-5 grid gap-4" onSubmit={save}>
    <fieldset className="grid min-w-0 gap-4 border-0 p-0" disabled={saving}>
      <legend className="mb-3 font-semibold">{host ? `Edit ${host.name}` : "New booking host"}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold">Name<Input name="name" defaultValue={host?.name} required maxLength={120} /></label>
        <label className="grid gap-1 text-sm font-semibold">Booking handle<Input name="handle" defaultValue={host?.handle} required maxLength={80} pattern="[a-z0-9\-]+" /></label>
        <label className="grid gap-1 text-sm font-semibold">Title<Input name="title" defaultValue={host?.title} required maxLength={180} /></label>
        <TimezonePicker label="Host timezone" value={timezone} onChange={setTimezone} required />
        <label className="grid gap-1 text-sm font-semibold sm:col-span-2">Biography<Textarea name="biography" defaultValue={host?.biography} required maxLength={2000} /></label>
      </div>
      <p className="text-sm font-semibold">Weekly hours</p>
      <WeeklyHours windows={windows} onChange={setWindows} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit">{saving ? "Saving…" : "Save host"}</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </fieldset>
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
  </form>;
}
