import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { Button, Card, Input, Select, noticeClassName } from "../../../app/ui/primitives";

export function RecordAssignment({ poolId, hosts, onRecorded }: { poolId: string;
  hosts: Array<{ hostId: string; name: string }>; onRecorded(): void }) {
  const [bookingId, setBookingId] = useState("");
  const [hostId, setHostId] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const response = await api.api.app.reports["round-robin"][":poolId"].assignments.$post({
        param: { poolId }, json: { bookingId: bookingId.trim(), hostId },
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      setBookingId("");
      setNotice(response.status === 201 ? "Booking assignment recorded." : "This booking assignment was already recorded.");
      onRecorded();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The assignment could not be recorded.");
    } finally {
      setWorking(false);
    }
  }

  return <Card className="p-5">
    <details>
      <summary className="cursor-pointer font-semibold">Record an assignment</summary>
      <p className="mt-3 text-sm text-soft" id="booking-id-hint">Use the booking ID from the end of its Dial URL. Recording adds an assignment to the report history.</p>
      <form onSubmit={record} className="mt-3">
        <fieldset className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]" disabled={working}>
          <label className="grid gap-2 text-sm font-semibold">Booking ID<Input aria-describedby="booking-id-hint" required minLength={26} maxLength={26}
            value={bookingId} onChange={event => setBookingId(event.currentTarget.value.trim())} /></label>
          <label className="grid gap-2 text-sm font-semibold">Assigned host<Select required value={hostId} onChange={event => setHostId(event.currentTarget.value)}>
            <option value="">Choose a host</option>
            {hosts.map(host => <option key={host.hostId} value={host.hostId}>{host.name}</option>)}
          </Select></label>
          <Button type="submit">{working ? "Recording…" : "Record assignment"}</Button>
        </fieldset>
      </form>
      {error ? <p role="alert" className={noticeClassName("error", "mt-3")}>{error}</p> : null}
      {notice ? <p role="status" className={noticeClassName("success", "mt-3")}>{notice}</p> : null}
    </details>
  </Card>;
}
