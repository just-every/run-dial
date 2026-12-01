import { useState, type FormEvent } from "react";
import { Button, Input, Textarea } from "../../../app/ui/primitives";
import { SettingReadState, useSettingRead, writeSetting } from "../../../app/ui/autosave-setting";
import { maxFollowUpDelayMinutes, type FollowUpSettings } from "../../../shared/follow-up-settings";

export function FollowUpEditor({ eventId }: { eventId: string }) {
  const path = `/api/app/event-types/${eventId}/follow-up`;
  const read = useSettingRead<FollowUpSettings>(path);
  return <section className="mt-6 grid gap-3 border-t border-line pt-6">
    <h3 className="font-bold">Post-meeting follow-up</h3>
    {read.value ? <FollowUpForm path={path} initial={read.value} /> : <SettingReadState error={read.error} retry={read.retry} />}
  </section>;
}

function FollowUpForm({ path, initial }: { path: string; initial: FollowUpSettings }) {
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ saved: boolean; message: string }>();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const settings: FollowUpSettings = {
      enabled: data.has("enabled"),
      delayMinutes: Number(data.get("delayMinutes")),
      requiresAttendance: data.has("requiresAttendance"),
      subject: String(data.get("subject")),
      text: String(data.get("text")),
    };
    setFeedback(undefined);
    setSaving(true);
    try {
      await writeSetting(path, settings, {});
      setFeedback({ saved: true, message: "Follow-up settings saved." });
    } catch (error) {
      setFeedback({ saved: false, message: error instanceof Error ? error.message : "Could not save follow-up settings." });
    } finally {
      setSaving(false);
    }
  }

  return <form aria-label="Post-meeting follow-up" onSubmit={save}>
    <fieldset disabled={saving} className="grid min-w-0 gap-4 border-0 p-0">
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
        <input type="checkbox" className="h-5 w-5 accent-ink" name="enabled" defaultChecked={initial.enabled} />
        Email invitees after the meeting
      </label>
      <p className="text-sm text-soft">Applies to bookings made while the follow-up is on.</p>
      <label className="grid gap-2 text-sm font-semibold">
        Minutes after the meeting ends
        <Input type="number" name="delayMinutes" min={0} max={maxFollowUpDelayMinutes} step={1} required defaultValue={initial.delayMinutes} />
      </label>
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
        <input type="checkbox" className="h-5 w-5 accent-ink" name="requiresAttendance" defaultChecked={initial.requiresAttendance} />
        Wait until the booking is marked attended
      </label>
      <label className="grid gap-2 text-sm font-semibold">
        Follow-up subject
        <Input name="subject" required maxLength={200} defaultValue={initial.subject} />
      </label>
      <label className="grid gap-2 text-sm font-semibold">
        Follow-up message
        <Textarea name="text" required rows={5} maxLength={8000} defaultValue={initial.text} />
      </label>
      <Button type="submit" className="w-fit">{saving ? "Saving…" : "Save follow-up"}</Button>
    </fieldset>
    {feedback && <p role={feedback.saved ? "status" : "alert"} className="mt-2 text-sm">{feedback.message}</p>}
  </form>;
}
