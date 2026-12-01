import { WaitlistOffer, WaitlistSignup } from "./group-waitlist";
import { translateBookingNotice } from "../../locales/client";
import { BookingPreferenceControls, BookingPresentation, useBookingPreferences } from "./booking-preferences";
import { AppointmentProducts } from "../../payments";
import { routingConversionForBooking } from "../../../shared/routing-handoff";
import { bookingAnalyticsEvent, useBookingAnalytics } from "./analytics";
import { formatDay } from "./invitee-time";
import { formatUsd, priceForDuration } from "../../../shared/event-price";
import { BookingChangeTerms } from "./booking-change-terms";
import { resolveLockedTimezone } from "../../../shared/timezone-lock";
import { LockedTimezoneNotice, useBrowserTimezone } from "./locked-timezone";
import { eventDurationOptions } from "../../../shared/event-duration";
import { DurationChoice } from "./duration-choice";
import { horizonLastDate } from "../../../shared/booking-horizon";
import { useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { RequestOrder } from "./request-order";
import { bookingPath, intakeReference, routedBookingPath } from "./navigation";
import { errorMessage, publicApi } from "../../../api/client";
import { TimezoneControl } from "./timezone-control";
import { deviceTimezone } from "../../../shared/timezone-choices";
import { useDocumentInstant } from "../../../app/document-data";
import { OfferDecline } from "./offer-decline";
import { PublicHeader, PublicTheme } from "./public-shell";
import { FlowShell } from "./flow-shell";
import type { PublicEventPayload } from "./types";
import type { PublicSelection } from "./selection-types";
import { rememberSelection } from "./selection-storage";
import { readRecoveryDraft } from "./booking-recovery-draft";
import { isCanonicalIanaTimeZone } from "../../../shared/scheduling";
import { postEmbedEvent } from "./embed-events";
import { DayTimePicker } from "./day-time-picker";
import { shiftHostDate, dateInZone, type PickerSlot as Slot, type PickerAvailability as Availability } from "./day-picker-model";

export function ChooseTime({ data, embedded = false, preview = false }: { data: PublicEventPayload; embedded?: boolean; preview?: boolean }) {
  useBookingAnalytics(embedded, preview, true);
  const presentation = useBookingPreferences({ language: data.eventType.confirmationLanguage, timeFormat: "12" });
  const { t, preferences } = presentation;
  const reads = useRef(new RequestOrder()), selectionReads = useRef(new RequestOrder()), selectingNow = useRef(false);
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const link = new URLSearchParams(search).get("link") ?? undefined;
  const [availability, setAvailability] = useState<Availability>();
  const [declined, setDeclined] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const [waitlist, setWaitlist] = useState<Slot>();
  const [offerToken, setOfferToken] = useState<string>();
  const eventParams = { handle: data.profile.handle, slug: data.eventType.slug };
  const [durationMinutes, setDurationMinutes] = useState(data.eventType.durationMinutes);
  const [week, setWeek] = useState<string>();
  const [inviteeTimezone, setInviteeTimezone] = useState<string>();
  const [selecting, setSelecting] = useState<string>();
  const [localTimezone, setLocalTimezone] = useState(data.profile.timezone);
  const [selectedDay, setSelectedDay] = useState<string>();
  const [hasRecoveryDraft, setHasRecoveryDraft] = useState(false);
  const instant = useDocumentInstant();
  const [today] = useState(() => dateInZone(instant, data.profile.timezone));
  const lockedTimezone = resolveLockedTimezone(data.eventType.bookingPolicy?.lockedTimezone);
  const browserTimezone = useBrowserTimezone();
  const displayTimezone = lockedTimezone ?? inviteeTimezone ?? localTimezone;
  useEffect(() => {
    const restore = () => {
      const query = new URLSearchParams(window.location.search);
      setOfferToken(new URLSearchParams(window.location.hash.slice(1)).get("offer") ?? undefined);
      setHasRecoveryDraft(Boolean(readRecoveryDraft(data.profile.handle, data.eventType.slug, intakeReference(query))));
      const savedDuration = Number(query.get("durationMinutes"));
      setDurationMinutes(eventDurationOptions(data.eventType).includes(savedDuration) ? savedDuration : data.eventType.durationMinutes);
      const savedZone = lockedTimezone ? null : query.get("timezone");
      const zone = savedZone && isCanonicalIanaTimeZone(savedZone) ? savedZone : deviceTimezone(data.profile.timezone);
      setLocalTimezone(zone);
      setInviteeTimezone(savedZone && isCanonicalIanaTimeZone(savedZone) ? savedZone : undefined);
      setWeek(query.get("week") ?? undefined); setSelectedDay(query.get("day") ?? undefined);
    };
    restore(); window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [data.profile.handle, data.profile.timezone, data.eventType.slug, lockedTimezone]);
  function remember(patch: Record<string, string>) {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(patch)) url.searchParams.set(key, value);
    window.history.pushState(null, "", url);
  }
  const refreshAvailability = useCallback(async (nextWeek = week) => {
    if (preview || offerToken) return;
    const currentRead = reads.current.begin();
    setNotice(""); setChecking(true);
    const query = { link, durationMinutes: String(durationMinutes), ...(nextWeek ? { week: nextWeek } : {}), ...(!lockedTimezone && inviteeTimezone ? { inviteeTimezone } : {}) };
    try {
      const response = await publicApi.api.public.book[":handle"][":slug"].availability.$get({ param: { handle: data.profile.handle, slug: data.eventType.slug }, query });
      if (response.ok) { const received = await response.json() as Availability; if (currentRead()) setAvailability(received); return; }
      const message = await errorMessage(response); if (currentRead()) { setAvailability(undefined); setNotice(message); }
    } catch { if (currentRead()) { setAvailability(undefined); setNotice("Availability could not be checked. Please retry."); } }
    finally { if (currentRead()) setChecking(false); }

  }, [data.eventType.slug, data.profile.handle, inviteeTimezone, preview, week, durationMinutes, lockedTimezone, link, offerToken]);
  useEffect(() => { const order = reads.current; void refreshAvailability(); return () => { order.invalidate(); }; }, [refreshAvailability]);

  useEffect(() => { const order = selectionReads.current; return () => { order.invalidate(); }; }, [data.profile.handle, data.eventType.slug, displayTimezone, durationMinutes]);

  async function select(slot: Pick<Slot, "startAt">, offer?: string) {
    if (selectingNow.current || checking && !offer) return;
    const selectionTimezone = lockedTimezone ? browserTimezone : displayTimezone;
    if (!selectionTimezone) { setNotice("Your browser timezone could not be detected. Check your device timezone and reload this page."); return; }
    const currentSelection = selectionReads.current.begin();
    selectingNow.current = true;
    setSelecting(slot.startAt); setNotice("");
    try {
      const { handle } = data.profile, { slug } = data.eventType;
      const routingConversion = embedded || preview ? undefined : routingConversionForBooking(handle, slug, window.location.hash);
      const response = await publicApi.api.public.book[":handle"][":slug"].selection.$post({ param: { handle, slug }, json: { link, routingConversion, startAt: slot.startAt, inviteeTimezone: selectionTimezone, durationMinutes, offer } });
      if (!currentSelection()) return;
      if (!response.ok) {
        if (response.status === 409 && !offer) { await refreshAvailability(); if (currentSelection()) setNotice("That time is no longer available. Choose from the current times."); return; }
        const message = await errorMessage(response); if (currentSelection()) setNotice(message); return;
      }
      const selected = await response.json() as PublicSelection;
      if (!currentSelection()) return;
      rememberSelection(data.profile.handle, data.eventType.slug, selected);
      if (!embedded && !preview) await bookingAnalyticsEvent("slot_selected", selected.nonce).catch(() => console.warn("Booking analytics could not be delivered."));
      const day = dateInZone(slot.startAt, displayTimezone);
      postEmbedEvent(embedded, { type: "dial:date-selected", date: day });
      const details = bookingPath(handle, slug, "/details", embedded, { nonce: selected.nonce, startAt: selected.selection.startAt, inviteeTimezone: selected.selection.inviteeTimezone, durationMinutes: String(durationMinutes), day, timezone: displayTimezone, ...(availability?.state === "available" ? { week: availability.week } : {}) }, window.location.search);
      window.location.assign(routingConversion ? routedBookingPath(details) : details);
    } catch { if (currentSelection()) setNotice("That time could not be checked. Please retry."); }
    finally { selectingNow.current = false; setSelecting(undefined); }
  }

  if (offerToken && !embedded && !preview && !link) return <FlowShell data={data} embedded={false} step={1}>
    <WaitlistOffer key={offerToken} event={eventParams} token={offerToken} timezone={displayTimezone} onClaim={slot => void select(slot, offerToken)} pending={Boolean(selecting)} />
    {notice ? <p className="pb-request-notice" role="status">{notice}</p> : null}
  </FlowShell>;

  const shownWeek = week ?? (availability?.state === "available" ? availability.week : undefined);
  const changeWeek = (days: number) => { if (shownWeek) { setWaitlist(undefined); const next = days < 0 && shiftHostDate(shownWeek, days) < today ? today : shiftHostDate(shownWeek, days); setWeek(next); setSelectedDay(undefined); if (!lockedTimezone) setInviteeTimezone(displayTimezone); remember({ week: next, timezone: displayTimezone, day: "" }); } };
  if (declined) return <PublicTheme><PublicHeader embedded={embedded} /><main className="pb-recovery">
    <section role="status"><h1>Offer declined.</h1><p>The host will be notified and any held times have been released.</p></section>
  </main></PublicTheme>;
  return <BookingPresentation preferences={preferences} documentLanguage={!preview}><FlowShell data={{ ...data, eventType: { ...data.eventType, durationMinutes } }} embedded={embedded} step={1}>
    {preview ? <p className="pb-preview-banner">Operator preview — providers are not used from preview.</p> : null}
    <div className="pb-event-heading"><div>
      <p className="pb-eyebrow">{data.eventType.title} · {durationMinutes} {t("minutes")}{data.eventType.price && priceForDuration(data.eventType.price, durationMinutes) !== undefined ? ` · ${formatUsd(priceForDuration(data.eventType.price, durationMinutes)!)}` : ""}</p>
      <h1>{t("Choose a day and time.")}</h1>
      <p className="pb-picker-availability-copy">{t("Times are checked against the host’s availability before confirmation.")}</p>
      <p className="pb-compact-event-copy">{data.eventType.description}</p>
      <p className="pb-compact-event-copy"><strong>{data.eventType.locationLabel}</strong></p>
    </div></div>
    {new URLSearchParams(search).get("notice") === "slot_changed" ? <p className="pb-request-notice" role="status">{t("That choice is no longer available. Choose another time.")}{hasRecoveryDraft ? ` ${t("Your details are saved for this booking.")}` : null}</p> : null}
    <BookingPreferenceControls presentation={presentation} />
    <DurationChoice options={eventDurationOptions(data.eventType)} selected={durationMinutes} disabled={Boolean(selecting) || checking} onChange={duration => { selectionReads.current.invalidate(); const day = selectedDay ?? (availability?.state === "available" && availability.slots[0] ? dateInZone(availability.slots[0].startAt, displayTimezone) : undefined); if (day) setSelectedDay(day); setDurationMinutes(duration); remember({ durationMinutes: String(duration), ...(day ? { day } : {}) }); }} />{lockedTimezone ? <LockedTimezoneNotice timezone={lockedTimezone} /> : <TimezoneControl timezone={displayTimezone} hostTimezone={data.profile.timezone} disabled={Boolean(selecting)} onChange={zone => { setInviteeTimezone(zone); remember({ timezone: zone }); }} />}
    {checking ? <p role="status">{t("Checking current times…")}</p> : null}
    {availability?.state === "available" ? <><section className="pb-week-navigation" aria-label={t("Availability week")}><button type="button" className="pb-secondary-button" disabled={Boolean(selecting) || availability.week <= today} onClick={() => changeWeek(-7)}>{t("Previous week")}</button><p>{formatDay(availability.week, preferences)} – {formatDay(shiftHostDate(availability.week, 6), preferences)}</p><button type="button" className="pb-secondary-button" disabled={Boolean(selecting) || shiftHostDate(availability.week, 7) > horizonLastDate(data.eventType, today)} onClick={() => changeWeek(7)}>{t("Next week")}</button></section><DayTimePicker lockedTimezone={lockedTimezone} availability={availability} timezone={displayTimezone} hostTimezone={data.profile.timezone} selectedDay={selectedDay} onDay={day => { setWaitlist(undefined); setSelectedDay(day); remember({ day, timezone: displayTimezone, week: availability.week }); postEmbedEvent(embedded, { type: "dial:date-selected", date: day }); }} onSelect={slot => void select(slot)} onWaitlist={!link && !preview ? setWaitlist : undefined} disabled={Boolean(selecting) || checking} /></> : <section className="pb-unavailable" aria-live="polite"><div><p className="pb-eyebrow">{availability || notice ? t("Booking temporarily unavailable") : t("Availability")}</p><h2>{availability || notice ? t("Times cannot be verified right now.") : t("Checking available times…")}</h2><p>{availability?.state === "temporarily_unavailable" ? t("Availability cannot be verified, so no time is offered.") : notice ? t("Please retry when availability can be checked.") : t("This page will update when availability has been checked.")}</p></div></section>}
    {waitlist ? <WaitlistSignup key={waitlist.startAt} event={eventParams} slot={waitlist} timezone={displayTimezone} refresh={() => void refreshAvailability()} onClose={() => setWaitlist(undefined)} /> : null}
    {!preview ? <AppointmentProducts handle={data.profile.handle} slug={data.eventType.slug} /> : null}
    <BookingChangeTerms policy={data.eventType.bookingPolicy} />
    {!preview && !embedded && data.offerDeclinable && link ? <OfferDecline handle={data.profile.handle} slug={data.eventType.slug} link={link} onDeclined={() => setDeclined(true)} /> : null}
    {data.eventType.alternativeRequestsEnabled ? <a className="pb-quiet-link" href={bookingPath(data.profile.handle, data.eventType.slug, "/request", embedded, {}, search)}>{t("None of these work?")}</a> : null}
    {notice ? <p className="pb-request-notice" role="status">{translateBookingNotice(preferences.language, notice)} <button type="button" className="pb-quiet-button" disabled={Boolean(selecting)} onClick={() => void refreshAvailability()}>{t("Reload times")}</button></p> : null}
  </FlowShell></BookingPresentation>;
}
