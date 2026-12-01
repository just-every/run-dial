import { formatTimezoneLabel } from "../../../shared/timezone-lock";
import { useBookingPresentation } from "./booking-preferences";
import { formatTime, formatDay, formatLockedTime } from "./invitee-time";
import { inviteeRecommendations } from "./slot-recommendations";
import { dateInZone, groupSlotsByDay, shiftHostDate, type PickerAvailability, type PickerSlot } from "./day-picker-model";
export function DayTimePicker({ availability, timezone, hostTimezone, selectedDay, onDay, onSelect, onWaitlist, disabled = false, lockedTimezone }: { lockedTimezone?: string | null; availability: Extract<PickerAvailability, { state: "available" }>; timezone: string; hostTimezone: string; selectedDay?: string; onDay: (day: string) => void; onSelect: (slot: PickerSlot) => void; onWaitlist?: (slot: PickerSlot) => void; disabled?: boolean }) {
  const { preferences, t } = useBookingPresentation();
  const waitlistSlots = onWaitlist ? availability.waitlistSlots ?? [] : [];
  const waitlistStarts = new Set(waitlistSlots.map(slot => slot.startAt));
  const days = groupSlotsByDay([...availability.slots, ...waitlistSlots], timezone);
  if (selectedDay && /^\d{4}-\d{2}-\d{2}$/.test(selectedDay) && selectedDay >= shiftHostDate(availability.week, -1) && selectedDay <= shiftHostDate(availability.week, 7) && Number.isFinite(Date.parse(`${selectedDay}T12:00:00Z`)) && !days.some(item => item.date === selectedDay)) {
    days.push({ date: selectedDay, slots: [] }); days.sort((a, b) => a.date.localeCompare(b.date));
  }
  const day = days.find(item => item.date === selectedDay) ?? days[0];
  const suggestions = inviteeRecommendations(availability.rankedSlots.filter(slot => dateInZone(slot.startAt, timezone) === day?.date), timezone, hostTimezone);
  const suggested = new Set(suggestions.map(slot => slot.startAt));
  const openTimes = day?.slots.filter(slot => !waitlistStarts.has(slot.startAt)) ?? [];
  const otherTimes = openTimes.filter(slot => !suggested.has(slot.startAt));
  const fullTimes = day?.slots.filter(slot => waitlistStarts.has(slot.startAt)) ?? [];
  const time = (slot: PickerSlot, reason?: import("../../locales/client").BookingMessage) => {
    return <button type="button" key={slot.startAt} className="pb-slot-button" data-start-at={slot.startAt} disabled={disabled} onClick={() => onSelect(slot)}><span>{lockedTimezone ? formatLockedTime(slot.startAt, timezone, preferences) : formatTime(slot.startAt, timezone, preferences)}</span>{lockedTimezone ? <small>{formatTimezoneLabel(slot.startAt, lockedTimezone)}</small> : null}{reason ? <em>{t(reason)}</em> : null}</button>;
  };
  return <div className="pb-day-picker">{!lockedTimezone && hostTimezone !== timezone ? <p className="pb-picker-host-zone">{t("Host time")}: {hostTimezone}</p> : null}<div role="group" aria-label={t("Choose a day")} className="pb-picker-days">{days.map(item => <button type="button" className="pb-picker-day" data-date={item.date} key={item.date} aria-pressed={item.date === day?.date} disabled={disabled} onClick={() => onDay(item.date)}>{formatDay(item.date, preferences)}</button>)}</div>{openTimes.length ? <><section aria-label={t("Suggested times")} className="pb-suggested-times"><h2>{t("Suggested times")}</h2><div className="pb-time-chips">{suggestions.map(slot => time(slot, slot.reason))}</div></section>{otherTimes.length ? <section aria-label={t("Other available times")}><h2>{t("Other times")}</h2><div className="pb-time-chips">{otherTimes.map(slot => time(slot))}</div></section> : null}</> : fullTimes.length ? null : <p className="pb-slot-empty">{day ? t("No times are left on this day. Choose another day or week.") : t("No times are open for this week. Try the next week or send a request.")}</p>}
    {fullTimes.length ? <section aria-label="Full sessions with a waitlist">
      <h2>Full sessions</h2>
      <div className="pb-time-chips">{fullTimes.map(slot => <button type="button" className="pb-slot-button" key={slot.startAt} data-waitlist-at={slot.startAt} disabled={disabled} onClick={() => onWaitlist?.(slot)}>
        <span>{lockedTimezone ? formatLockedTime(slot.startAt, timezone, preferences) : formatTime(slot.startAt, timezone, preferences)}</span>
        <small>Join waitlist</small>
      </button>)}</div>
    </section> : null}
  </div>;
}
