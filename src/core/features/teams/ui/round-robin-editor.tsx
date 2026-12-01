import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { Button, Card, Input, noticeClassName, Select } from "../../../app/ui/primitives";
import { saveBeforeLeaving } from "../../../app/ui/autosave/leave-guard";
import { useHydrated } from "../../../app/use-hydrated";
import type { EventTypeRecord } from "../../event-types";
import { useCalendarFreeHosts } from "../../host-profile/ui";
import { roundRobinPriorities, type RoundRobinSettings } from "../round-robin-settings";

type Member = RoundRobinSettings["hosts"][number];

export function RoundRobinEditor({ event, onSaved }: { event: EventTypeRecord; onSaved(settings: RoundRobinSettings | null): void }) {
  const hydrated = useHydrated();
  const { hosts, error: hostError, load } = useCalendarFreeHosts();
  const [enabled, setEnabled] = useState(Boolean(event.roundRobin));
  const [mode, setMode] = useState<RoundRobinSettings["mode"]>(event.roundRobin?.mode ?? "availability");
  const [members, setMembers] = useState<Member[]>(event.roundRobin?.hosts ?? []);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function save(submit: FormEvent) {
    submit.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setStatus("");
    try {
      if (!await saveBeforeLeaving()) throw new Error("Save the event details before saving the host pool.");
      const response = await api.api.app["event-types"][":id"]["round-robin"].$put({
        param: { id: event.id }, json: { settings: enabled ? { mode, hosts: members } : null },
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const { settings } = await response.json() as { settings: RoundRobinSettings | null };
      onSaved(settings);
      setStatus("Host pool saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The host pool could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return <Card className="min-w-0 p-5 sm:p-6">
    <form onSubmit={save} className="grid gap-4">
      <h2 className="text-lg font-bold">Round-robin booking</h2>
      <p className="text-sm text-soft">Choose at least two calendar-free hosts. Dial uses each host’s profile hours and assigns one available host when an invitee confirms.</p>
      <fieldset className="grid gap-4 border-0 p-0" disabled={!hydrated || saving}>
        {event.status === "draft" ? <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={enabled} onChange={change => setEnabled(change.target.checked)} /> Enable round-robin
        </label> : null}
        {enabled ? <>
          <label className="grid max-w-sm gap-2 text-sm font-semibold">Distribution
            <Select value={mode} onChange={change => setMode(change.target.value as RoundRobinSettings["mode"])}>
              <option value="availability">Optimize for availability</option>
              <option value="equal_distribution">Equal distribution</option>
            </Select>
          </label>
          <p className="text-sm text-soft">Weights set the target shares. Equal distribution offers times from the hosts furthest behind their share over the last 30 days.</p>
          {hosts && hosts.length < 2 ? <p className="text-sm text-soft">Add another calendar-free host in Settings.</p> : null}
          {hosts?.map(host => {
            const member = members.find(candidate => candidate.hostId === host.id);
            function update(values: Partial<Member>) {
              setMembers(current => current.map(candidate => candidate.hostId === host.id ? { ...candidate, ...values } : candidate));
            }
            return <div key={host.id} className="grid items-end gap-2 rounded-xl border p-3 sm:grid-cols-[minmax(0,1fr)_9rem_6rem]">
              <label className="flex min-h-10 items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={Boolean(member)} onChange={change => setMembers(current => change.target.checked
                  ? [...current, { hostId: host.id, priority: "medium", weight: 1 }] : current.filter(candidate => candidate.hostId !== host.id))} />
                <span>{host.name} <span className="font-normal text-soft">· {host.timezone}</span></span>
              </label>
              {member ? <>
                <label className="grid gap-1 text-sm">Priority <Select aria-label={`Priority for ${host.name}`} value={member.priority} onChange={change => update({ priority: change.target.value as Member["priority"] })}>
                  {roundRobinPriorities.map(priority => <option key={priority} value={priority}>{priority[0].toUpperCase() + priority.slice(1)}</option>)}
                </Select></label>
                <label className="grid gap-1 text-sm">Weight <Input aria-label={`Weight for ${host.name}`} type="number" min={1} max={100} required value={member.weight || ""} onChange={change => update({ weight: Number(change.target.value) })} /></label>
              </> : null}
            </div>;
          })}
        </> : null}
        {hostError ? <p role="alert" className={noticeClassName("error")}>{hostError} <button type="button" className="underline" onClick={() => void load()}>Retry</button></p> : null}
        {enabled || event.roundRobin ? <Button type="submit" className="w-fit" disabled={enabled && (members.length < 2 || !hosts)}>{saving ? "Saving…" : "Save host pool"}</Button> : null}
      </fieldset>
      {status ? <p role="status" className="text-sm text-soft">{status}</p> : null}
      {error ? <p role="alert" className={noticeClassName("error")}>{error}</p> : null}
    </form>
  </Card>;
}
