import ICAL from "ical.js";
import { calendarInstant, calendarText, foldCalendarLine } from "./ical-text";
import { invalidDav } from "./caldav-xml";
import type { ManagedCalendarChange, ManagedCalendarEvent } from "./types";

export function parseCalendar(data: string) {
  try {
    const component = new ICAL.Component(ICAL.parse(data));
    if (component.name !== "vcalendar") invalidDav();
    return component;
  } catch { return invalidDav(); }
}

export function calendarTimezone(data: string | undefined) {
  if (!data) return ICAL.Timezone.utcTimezone;
  const zone = parseCalendar(data).getFirstSubcomponent("vtimezone");
  if (!zone) invalidDav();
  return new ICAL.Timezone({ component: zone });
}

export function events(data: string) {
  const entries = parseCalendar(data).getAllSubcomponents("vevent");
  if (!entries.length) invalidDav();
  return entries;
}

type Component = ReturnType<typeof parseCalendar>;
type Zone = ReturnType<typeof calendarTimezone>;

function toInstant(time: InstanceType<typeof ICAL.Time>, zone: Zone) {
  const value = time.clone();
  if (value.isDate || value.zone === ICAL.Timezone.localTimezone) value.zone = zone;
  return new Date(value.toUnixTime() * 1000).toISOString();
}

export function usesFloatingTime(event: Component) {
  const start = event.getFirstPropertyValue("dtstart");
  return start instanceof ICAL.Time && (start.isDate || start.zone === ICAL.Timezone.localTimezone);
}

export function eventTimes(component: Component, defaultZone = ICAL.Timezone.utcTimezone) {
  if (["rrule", "rdate", "exrule", "exdate"].some(rule => component.hasProperty(rule))) invalidDav();
  const event = new ICAL.Event(component);
  const start = event.startDate;
  if (!(start instanceof ICAL.Time) || (start.zone === ICAL.Timezone.localTimezone && component.getFirstProperty("dtstart")?.getParameter("tzid"))) invalidDav();
  const end = event.endDate;
  if (!(end instanceof ICAL.Time) || (end.zone === ICAL.Timezone.localTimezone && component.getFirstProperty("dtend")?.getParameter("tzid"))) invalidDav();
  const startAt = toInstant(start, defaultZone), endAt = toInstant(end, defaultZone);
  if (endAt < startAt) invalidDav();
  return { startAt, endAt };
}

export function managedIdentity(component: Component, bookingId: string, uid = `dial-${bookingId}@dial`) {
  return component.getFirstPropertyValue("uid") === uid && component.getFirstPropertyValue("x-dial-booking") === bookingId;
}

export function managedChange(component: Component, target: { bookingId: string; providerEventId: string }, lastModified?: string): Extract<ManagedCalendarChange, { kind: "changed" }> | undefined {
  const occurrenceId = component.getFirstPropertyValue("x-dial-occurrence");
  if (!managedIdentity(component, target.bookingId) || typeof occurrenceId !== "string" || !occurrenceId) return;
  const updated = component.getFirstPropertyValue("last-modified") ?? component.getFirstPropertyValue("dtstamp");
  const protocolTime = lastModified ? Date.parse(lastModified) : NaN;
  const authoredTime = updated instanceof ICAL.Time ? updated.toUnixTime() * 1000 : NaN;
  const timestamp = Math.max(Number.isFinite(protocolTime) ? protocolTime : 0, Number.isFinite(authoredTime) ? authoredTime : 0);
  if (!timestamp) invalidDav();
  const location = component.getFirstPropertyValue("location");
  return { ...target, kind: "changed", occurrenceId, updatedAt: new Date(timestamp).toISOString(), ...eventTimes(component), location: typeof location === "string" ? location : "" };
}

export function managedFile(event: ManagedCalendarEvent, organizer: string | undefined, updatedAt: string, sequence: number) {
  const stamp = calendarInstant(updatedAt);
  const address = (email: string) => `mailto:${encodeURIComponent(email).replaceAll("%40", "@")}`;
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Dial//Booking//EN", "BEGIN:VEVENT",
    `UID:${calendarText(event.icalUid)}`, `DTSTAMP:${stamp}`, `LAST-MODIFIED:${stamp}`, `SEQUENCE:${sequence}`,
    `DTSTART:${calendarInstant(event.startAt)}`, `DTEND:${calendarInstant(event.endAt)}`,
    `SUMMARY:${calendarText(event.title)}`, `DESCRIPTION:${calendarText(event.description)}`, `LOCATION:${calendarText(event.location)}`,
    `TRANSP:${event.transparency === "transparent" ? "TRANSPARENT" : "OPAQUE"}`,
    `X-DIAL-BOOKING:${calendarText(event.bookingId)}`, `X-DIAL-OCCURRENCE:${calendarText(event.occurrenceId)}`,
    `X-DIAL-COMMAND:${calendarText(event.idempotencyKey)}`,
    ...(organizer ? [`ORGANIZER:${address(organizer)}`] : []),
    ...[event.inviteeEmail, ...(event.guestEmails ?? [])].filter(Boolean).map(email => `ATTENDEE;CUTYPE=INDIVIDUAL:${address(email)}`),
    "END:VEVENT", "END:VCALENDAR",
  ].map(foldCalendarLine).join("\r\n") + "\r\n";
}
