import { useBookingPresentation } from "./booking-preferences";
import { LockedBookingTime } from "./locked-timezone";
import { DurationChoice } from "./duration-choice";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, publicApi } from "../../../api/client";
import { useDocumentInstant } from "../../../app/document-data";
import { DayTimePicker } from "./day-time-picker";
import { dateInZone, shiftHostDate, type PickerAvailability, type PickerSlot } from "./day-picker-model";
import { TimezoneControl } from "./timezone-control";
import { RequestOrder } from "./request-order";
import { formatRange, formatDay } from "./invitee-time";
import type { PublicSelection } from "./selection-types";
import type { Confirmation } from "./types";

type Change = { nonce: string; startAt: string; inviteeTimezone: string; reason?: string };
const invitationReschedule = publicApi.api.public.manage.calendar.reschedule[":token"];
const manageReschedule = publicApi.api.public.manage[":token"].reschedule;

type RescheduleProps = {
  token: string;
  booking: Pick<Confirmation, "event" | "host" | "occurrence" | "lockedTimezone" | "rescheduleRequest" | "changePolicy">;
  timezone: string;
  onTimezoneChange: (zone: string) => void;
  onBusy?: (busy: boolean) => void;
  onPending?: (pending: boolean) => void;
} & ({ invitation: true; onBooked: () => void } | { invitation?: false; onBooked: (booking: Confirmation) => void });

export function ManageReschedule(props: RescheduleProps) {
  const { token, booking, timezone, onTimezoneChange, onBusy, onPending, invitation } = props;
  const api = invitation ? invitationReschedule : manageReschedule;
  const { preferences, t } = useBookingPresentation();
  const instant = useDocumentInstant();
  const displayTimezone = booking.lockedTimezone ?? timezone;
  const requestOpen = !booking.rescheduleRequest?.archiveHistorical && booking.rescheduleRequest?.state === "open";
  const rescheduleAllowed = requestOpen || booking.changePolicy?.rescheduleAllowed !== false;
  const [reason, setReason] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(booking.event.durationMinutes);
  const [week, setWeek] = useState<string>(), [day, setDay] = useState<string>();
  const [availability, setAvailability] = useState<PickerAvailability & { durationOptionsMinutes?: number[] }>(), [selection, setSelection] = useState<PublicSelection>();
  const [checking, setChecking] = useState(false), [working, setWorking] = useState(false), [pending, setPending] = useState(false), [notice, setNotice] = useState("");
  const reads = useRef(new RequestOrder()), selections = useRef(new RequestOrder()), posting = useRef(false), attempt = useRef<Change | undefined>(undefined), uncertain = useRef(false);
  const today = dateInZone(instant, booking.host.timezone);
  const refresh = useCallback(async () => {
    if (!rescheduleAllowed) return;
    const current = reads.current.begin(); setChecking(true); setNotice("");
    try {
      const response = await api.availability.$get({ param: { token }, query: { durationMinutes: String(durationMinutes), ...(!booking.lockedTimezone ? { inviteeTimezone: timezone } : {}), ...(week ? { week } : {}) } });
      if (!current()) return;
      if (response.ok) {
        const value = await response.json() as PickerAvailability & { durationOptionsMinutes?: number[] };
        if (current()) {
          const differentTime = (slot: PickerSlot) => slot.startAt !== booking.occurrence.startAt;
          setAvailability(value.state === "available" ? { ...value, slots: value.slots.filter(differentTime), rankedSlots: value.rankedSlots.filter(differentTime), recommendations: value.recommendations.filter(differentTime) } : value);
        }
      }
      else { const message = await errorMessage(response); if (current()) { setAvailability(undefined); setNotice(message); } }
    } catch { if (current()) { setAvailability(undefined); setNotice("Available times could not be checked. Please retry."); } }
    finally { if (current()) setChecking(false); }
  }, [api, token, timezone, week, durationMinutes, booking.lockedTimezone, booking.occurrence.startAt, rescheduleAllowed]);
  useEffect(() => { void refresh(); const order = reads.current; return () => order.invalidate(); }, [refresh]);
  useEffect(() => { const order = selections.current; return () => order.invalidate(); }, []);
  function change(clear: () => void) { if (attempt.current || posting.current) return; selections.current.invalidate(); setSelection(undefined); clear(); }
  async function select(slot: PickerSlot) {
    if (!rescheduleAllowed || posting.current || checking || attempt.current || slot.startAt === booking.occurrence.startAt) return;
    if (booking.lockedTimezone && !timezone) { setNotice("Your browser timezone could not be detected. Check your device timezone and reload this page."); return; }
    const current = selections.current.begin(); posting.current = true; setWorking(true); onBusy?.(true); setNotice("");
    try {
      const response = await api.selection.$post({ param: { token }, json: { startAt: slot.startAt, inviteeTimezone: timezone, durationMinutes } });
      if (!current()) return;
      if (response.ok) { const value = await response.json() as PublicSelection; if (current()) setSelection(value); }
      else { const message = await errorMessage(response); if (current()) { setSelection(undefined); if (response.status === 409) await refresh(); setNotice(message); } }
    } catch { if (current()) setNotice("That time could not be checked. Please choose it again."); }
    finally { posting.current = false; setWorking(false); onBusy?.(false); }
  }
  async function confirm() {
    if (!rescheduleAllowed || !selection || posting.current) return;
    attempt.current ??= { nonce: selection.nonce, startAt: selection.selection.startAt, inviteeTimezone: selection.selection.inviteeTimezone, reason: reason || undefined };
    setPending(true); onPending?.(true);
    posting.current = true; setWorking(true); onBusy?.(true); setNotice("");
    try {
      const response = await api.$post({ param: { token }, json: attempt.current });
      if (response.ok) {
        if (props.invitation) props.onBooked();
        else props.onBooked(await response.json() as Confirmation);
        return;
      }
      const message = await errorMessage(response);
      if (!uncertain.current && response.status >= 400 && response.status < 500) { attempt.current = undefined; setPending(false); onPending?.(false); setSelection(undefined); await refresh(); }
      if (response.status >= 500) uncertain.current = true;
      setNotice(message);
    } catch { uncertain.current = true; setNotice(invitation
      ? "The result could not be received. Check your email for a reschedule confirmation, or try again."
      : "The result could not be received. Confirm again to retrieve the same reschedule; your original booking stays visible until its result is verified."); }
    finally { posting.current = false; setWorking(false); onBusy?.(false); }
  }
  if (!rescheduleAllowed) return null;
  const blocked = working || checking || pending;
  return <div className="pb-manage-picker"><h2>{t("Choose a new day and time")}</h2><p>{requestOpen && booking.rescheduleRequest?.releaseTime ? t("Your original time is no longer reserved. Pick and confirm an available new time below.") : t("Your current time stays reserved until the new booking is confirmed.")}</p>{!requestOpen ? <DurationChoice options={[...new Set([booking.event.durationMinutes, ...(availability?.durationOptionsMinutes ?? [])])]} selected={durationMinutes} disabled={blocked} onChange={duration => change(() => { if (!day && availability?.state === "available" && availability.slots[0]) setDay(dateInZone(availability.slots[0].startAt, displayTimezone)); setDurationMinutes(duration); })} /> : <p>{t("Duration")}: {booking.event.durationMinutes} {t("minutes")}</p>}{booking.lockedTimezone ? null : <TimezoneControl timezone={timezone} hostTimezone={booking.host.timezone} disabled={blocked} onChange={zone => change(() => { onTimezoneChange(zone); setDay(undefined); })} />}{checking || (working && !pending) ? <p role="status">{checking ? t("Checking current times…") : t("Checking your selected time…")}</p> : null}{availability?.state === "available" ? <><nav className="pb-week-navigation" aria-label={t("Reschedule week")}><button type="button" className="pb-secondary-button" disabled={blocked || availability.week <= today} onClick={() => change(() => { setWeek(shiftHostDate(availability.week, -7) < today ? today : shiftHostDate(availability.week, -7)); setDay(undefined); })}>{t("Previous week")}</button><p>{formatDay(availability.week, preferences)} – {formatDay(shiftHostDate(availability.week, 6), preferences)}</p><button type="button" className="pb-secondary-button" disabled={blocked} onClick={() => change(() => { setWeek(shiftHostDate(availability.week, 7)); setDay(undefined); })}>{t("Next week")}</button></nav><DayTimePicker lockedTimezone={booking.lockedTimezone} availability={availability} timezone={displayTimezone} hostTimezone={booking.host.timezone} selectedDay={day} onDay={value => change(() => setDay(value))} onSelect={slot => void select(slot)} disabled={blocked} /></> : !checking ? <div><p>{availability?.state === "temporarily_unavailable" ? t("The connected calendar cannot be read, so no time is offered.") : t("No verified time can be offered right now.")}</p><button type="button" className="pb-secondary-button" disabled={working || pending} onClick={() => void refresh()}>{t("Reload times")}</button></div> : null}{selection ? <div className="pb-reschedule-review">{booking.lockedTimezone ? <><p>{t("New time")}:</p><LockedBookingTime startAt={selection.selection.startAt} endAt={selection.selection.endAt} timezone={booking.lockedTimezone} browserTimezone={timezone} /></> : <p>{t("New time")}: {formatRange(selection.selection.startAt, selection.selection.endAt, displayTimezone, preferences)}</p>}<label className="pb-manage-reason">{t("Reason for rescheduling (optional)")}<textarea disabled={blocked} value={reason} onChange={event => setReason(event.target.value)} /></label><button type="button" className="pb-primary-button" disabled={working} onClick={() => void confirm()}>{working ? t("Rescheduling…") : pending ? t("Check reschedule result") : t("Confirm reschedule")}</button>{working ? <p role="status">{t("Rescheduling your booking. Please keep this page open while the new time is confirmed.")}</p> : null}</div> : null}{notice ? <p role="status">{notice}</p> : null}</div>;
}
