import { useState, type FormEvent } from "react";
import { errorMessage } from "../../../api/client";
import { readSetting, SettingReadState, useSettingRead } from "../../../app/ui/autosave-setting";
import { Button, Input, Textarea } from "../../../app/ui/primitives";
import type { CustomReminderPreview, CustomReminderView } from "../../workflows";
import { customReminderVariables, type CustomReminderInput } from "../../../shared/custom-reminder";
import { CustomReminderDeliveries } from "./custom-reminder-deliveries";

export function CustomReminderEditor({ eventId, hostTimezone }: { eventId: string; hostTimezone: string }) {
  const path = `/api/app/event-types/${eventId}/custom-reminder`;
  const read = useSettingRead<CustomReminderView>(path);
  return read.value
    ? <CustomReminderForm path={path} initial={read.value} hostTimezone={hostTimezone} />
    : <SettingReadState error={read.error} retry={read.retry} />;
}

function CustomReminderForm({ path, initial, hostTimezone }: { path: string; initial: CustomReminderView; hostTimezone: string }) {
  const [view, setView] = useState(initial);
  const [settings, setSettings] = useState(initial.settings);
  const [offset, setOffset] = useState(String(initial.settings.offsetMinutes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [preview, setPreview] = useState<CustomReminderPreview>();

  function edit(patch: Partial<CustomReminderInput>) {
    setSettings(current => ({ ...current, ...patch }));
    setSaved(false);
    setPreview(undefined);
    setError("");
  }

  async function action(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const isPreview = submitter?.value === "preview";
    const input = { ...settings, offsetMinutes: Number(offset) };
    setBusy(true);
    setError("");
    try {
      const response = await fetch(isPreview ? `${path}/preview` : path, {
        method: isPreview ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      if (isPreview) setPreview(await response.json() as CustomReminderPreview);
      else {
        const updated = await response.json() as CustomReminderView;
        setView(updated);
        setSettings(updated.settings);
        setOffset(String(updated.settings.offsetMinutes));
        setSaved(true);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The reminder could not be updated.");
    } finally { setBusy(false); }
  }

  return <div className="grid min-w-0 gap-6">
    <form aria-label="Custom invitee reminder" className="grid min-w-0 gap-4" onSubmit={event => void action(event)}>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
          <input type="checkbox" className="h-5 w-5 accent-ink" checked={settings.enabled} onChange={event => edit({ enabled: event.target.checked })} />
          Send a custom reminder to the invitee
        </label>
        <p className="text-sm text-soft">New bookings and reschedules use these settings. Turning the reminder off skips queued copies.</p>
        <label className="grid gap-2 text-sm font-semibold">Minutes before the meeting
          <Input className="max-w-48" type="number" inputMode="numeric" min={1} max={10080} step={1} required value={offset}
            onChange={event => { setOffset(event.target.value); edit({}); }} />
        </label>
        <label className="grid gap-2 text-sm font-semibold">Subject
          <Input required maxLength={200} value={settings.subject} onChange={event => edit({ subject: event.target.value })} />
        </label>
        <label className="grid gap-2 text-sm font-semibold">Message
          <Textarea required maxLength={8000} rows={7} value={settings.text} onChange={event => edit({ text: event.target.value })} />
        </label>
        <details className="text-sm text-soft">
          <summary className="cursor-pointer font-semibold">Template variables</summary>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            {customReminderVariables.map(name => <li key={name}><code>{`{${name}}`}</code>{name === "manage link" ? " (message only)" : ""}</li>)}
          </ul>
        </details>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" value="save">Save reminder</Button>
          <Button type="submit" value="preview" variant="quiet">Preview email</Button>
          {saved ? <span role="status" className="text-sm text-soft">Reminder saved</span> : null}
        </div>
      </fieldset>
      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
    </form>
    {preview ? <section aria-label="Reminder email preview" className="grid min-w-0 gap-2 rounded-lg border border-line p-4">
      <h3 className="text-sm font-semibold">{preview.source === "booking" ? "Preview from the latest booking" : "Preview with example details"}</h3>
      <p className="break-words text-sm font-semibold">{preview.subject}</p>
      <p className="whitespace-pre-wrap break-words text-sm text-soft">{preview.text}</p>
    </section> : null}
    <CustomReminderDeliveries deliveries={view.deliveries} hostTimezone={hostTimezone}
      refresh={async () => { setView(await readSetting<CustomReminderView>(path)); }} />
  </div>;
}
