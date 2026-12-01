import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { saveBeforeLeaving } from "../../../app/ui/autosave/leave-guard";
import { Button, Card, PlainLink, noticeClassName } from "../../../app/ui/primitives";
import { managedTemplateFields, managedTemplateLabels, type ManagedTemplateField } from "../../../shared/managed-template-fields";

type Settings = {
  hosts: { id: string; name: string; email: string }[];
  lockedFields: ManagedTemplateField[] | null;
  copies: { operatorId: string | null; eventId: string }[];
};

export function ManagedTemplatePanel({ eventId }: { eventId: string }) {
  const [settings, setSettings] = useState<Settings>();
  const [operatorIds, setOperatorIds] = useState<string[]>([]);
  const [lockedFields, setLockedFields] = useState<ManagedTemplateField[]>(["duration"]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const endpoint = api.api.app.teams.templates[":id"];
  const param = { id: eventId };

  async function readSettings() {
    const response = await endpoint.$get({ param });
    if (!response.ok) throw new Error(await errorMessage(response));
    setSettings(await response.json());
  }
  function load() {
    setError("");
    void readSettings().catch(reason => setError(reason.message));
  }
  async function distribute(event: FormEvent) {
    event.preventDefault();
    if (working || !settings) return;
    setWorking(true);
    setError("");
    setNotice("");
    try {
      if (!await saveBeforeLeaving()) return;
      const response = await endpoint.$post({ param, json: { operatorIds, lockedFields: settings.lockedFields ?? lockedFields } });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json();
      setOperatorIds(result.skipped.filter(host => host.reason !== "host_unavailable").map(host => host.operatorId));
      const count = result.copies.length;
      setNotice(count ? `Distributed to ${count} ${count === 1 ? "operator" : "operators"}.` : "");
      await readSettings();
      if (result.skipped.length) setError(result.skipped.map(host => {
        const name = settings.hosts.find(person => person.id === host.operatorId)?.name ?? "Selected operator";
        const reason = host.reason === "host_unavailable" ? "operator is no longer available"
          : host.reason === "source_changed" ? "the source changed during distribution. Retry from the latest settings"
          : `${host.limitName === "event_types_per_host" ? "host" : "workspace"} event-type limit reached (${host.limit})`;
        return `${name}: ${reason}.`;
      }).join(" "));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Distribution could not be checked. Reload the template before retrying.");
    } finally { setWorking(false); }
  }
  return <Card className="min-w-0 p-5 sm:p-6"><details onToggle={event => {
    if (event.currentTarget.open && !settings) load();
  }}>
    <summary className="cursor-pointer font-bold">Managed event template</summary>
    <div className="mt-4 grid gap-4">
      <p className="text-sm text-soft">Give selected workspace owners a draft copy. Copies use this installation’s shared booking profile and calendar. Changes to locked settings update every copy.</p>
      {error ? <p role="alert" className={noticeClassName("error")}>{error}</p> : null}
      {notice ? <p role="status" className={noticeClassName("success")}>{notice}</p> : null}
      {!settings ? error ? <Button type="button" variant="secondary" onClick={load}>Reload operators</Button> : <p role="status">Loading operators…</p> : null}
      {settings ? <form className="grid gap-4" onSubmit={distribute}>
        <fieldset disabled={working || !!settings.lockedFields} className="grid gap-2">
          <legend className="mb-2 font-semibold">Locked settings</legend>
          {managedTemplateFields.map(field => <label key={field} className="flex items-center gap-2">
            <input type="checkbox" checked={(settings.lockedFields ?? lockedFields).includes(field)}
              onChange={event => setLockedFields(current => event.target.checked ? [...current, field] : current.filter(value => value !== field))} />
            {managedTemplateLabels[field]}
          </label>)}
        </fieldset>
        <fieldset disabled={working} className="grid gap-2">
          <legend className="mb-2 font-semibold">Workspace owners</legend>
          {settings.hosts.map(host => {
            const assigned = settings.copies.find(copy => copy.operatorId === host.id);
            return <div key={host.id} className="flex flex-wrap items-center gap-x-3">
              <label className="inline-flex min-h-9 items-center gap-2 break-all">
                <input type="checkbox" checked={!!assigned || operatorIds.includes(host.id)} disabled={!!assigned}
                  onChange={event => setOperatorIds(current => event.target.checked ? [...current, host.id] : current.filter(id => id !== host.id))} />
                {host.name || host.email}
              </label>
              {assigned ? <PlainLink to="/app/event-types/$id" params={{ id: assigned.eventId }} className="text-sm underline">Open copy<span className="sr-only"> for {host.name || host.email}</span></PlainLink> : null}
            </div>;
          })}
        </fieldset>
        <Button type="submit" variant="secondary" className="w-fit" disabled={working || !operatorIds.length || !(settings.lockedFields ?? lockedFields).length}>
          {working ? "Distributing…" : "Distribute template"}
        </Button>
      </form> : null}
    </div>
  </details></Card>;
}
