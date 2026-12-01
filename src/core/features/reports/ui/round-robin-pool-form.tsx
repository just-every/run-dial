import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { useRecordRead } from "../../../app/use-record-read";
import { Button, Card, Input, Select, noticeClassName } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import type { RoundRobinRepository } from "../../teams";
import { RegisterPoolHost } from "./register-pool-host";

type Options = Awaited<ReturnType<RoundRobinRepository["options"]>>;

export function RoundRobinPoolForm({ used, onCreated }: { used: string[]; onCreated(id: string): void }) {
  const [revision, setRevision] = useState(0);
  const options = useRecordRead<Options>("/api/app/reports/round-robin/options", revision);
  const [eventTypeId, setEventTypeId] = useState("");
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  if (!options.data) return <WorkspaceLoadState error={options.error} label="Loading pool options…" onRetry={async () => setRevision(revision + 1)} />;
  const { hosts, events, unregistered } = options.data;
  const available = events.filter(event => !used.includes(event.id));

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError("");
    try {
      const response = await api.api.app.reports["round-robin"].$post({
        json: { eventTypeId, hosts: Object.entries(weights).map(([hostId, value]) => ({ hostId, weight: Number(value) })) },
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      onCreated((await response.json()).id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The pool could not be created.");
    } finally {
      setWorking(false);
    }
  }

  return <Card className="grid gap-4 p-5">
    <h2 className="text-lg font-bold">Add reporting pool</h2>
    {available.length && unregistered.length ? <RegisterPoolHost people={unregistered} onRegistered={() => setRevision(current => current + 1)} /> : null}
    {!available.length || hosts.length < 2
      ? <p className="text-sm text-soft">{!available.length ? "Create an event type without a reporting pool first." : unregistered.length
        ? "Register a second host to create this pool." : "A pool needs two hosts. Ask the owner to invite another operator in Settings. Once they sign in, register them here."}</p>
      : <form onSubmit={create}>
        <fieldset disabled={working} className="grid gap-4">
          <label className="grid gap-2 text-sm font-semibold">Event type<Select required value={eventTypeId} onChange={event => setEventTypeId(event.currentTarget.value)}>
            <option value="">Choose an event type</option>
            {available.map(event => <option key={event.id} value={event.id}>{event.title}</option>)}
          </Select></label>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-semibold">Hosts and weights</legend>
            <p className="mb-1 text-sm text-soft">Select at least two hosts. A weight of 2 targets twice as many assignments as a weight of 1.</p>
            {hosts.map(host => <div key={host.id} className="grid items-center gap-2 rounded-xl bg-row px-3 py-2 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={Object.hasOwn(weights, host.id)} onChange={event => {
                  const next = { ...weights };
                  if (event.currentTarget.checked) next[host.id] = "1";
                  else delete next[host.id];
                  setWeights(next);
                }} />
                {host.name}
              </label>
              {Object.hasOwn(weights, host.id) ? <label className="flex items-center gap-2 text-sm">Weight
                <Input aria-label={`Weight for ${host.name}`} type="number" required min={1} max={100} value={weights[host.id]}
                  onChange={event => setWeights({ ...weights, [host.id]: event.currentTarget.value })} />
              </label> : null}
            </div>)}
          </fieldset>
          <Button className="justify-self-start" type="submit" disabled={working || !eventTypeId || Object.keys(weights).length < 2}>
            {working ? "Creating…" : "Create pool"}
          </Button>
        </fieldset>
      </form>}
    {error ? <p role="alert" className={noticeClassName("error")}>{error}</p> : null}
  </Card>;
}
