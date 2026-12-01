import { discoverCalendars } from "./caldav-discovery";
import { CaldavHttp } from "./caldav-http";
import { calendarTimezone, events, eventTimes, managedChange, managedFile, managedIdentity, usesFloatingTime } from "./caldav-ical";
import { caldav, dav, invalidDav, property, xmlText, type DavEntry } from "./caldav-xml";
import { calendarInstant } from "./ical-text";
import { ProviderFailure, type BusyInterval, type CalendarAdapter, type KnownManagedCalendarEvent, type ManagedCalendarEvent, type ManagedCalendarChange, type ManagedEventInspection } from "./types";

const dataProperty = (inside = "") => `<d:prop><d:getlastmodified/><c:calendar-data>${inside}</c:calendar-data></d:prop>`;
const eventFilter = (inside: string) => `<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">${inside}</c:comp-filter></c:comp-filter></c:filter>`;
const eventPrefix = "caldav:";
const busyFields = ["UID", "DTSTART", "DTEND", "DURATION", "STATUS", "TRANSP", "RRULE", "RDATE", "EXRULE", "EXDATE", "RECURRENCE-ID"];
const busyProjection = `<c:comp name="VCALENDAR"><c:prop name="VERSION"/><c:comp name="VTIMEZONE"/><c:comp name="VEVENT">
  ${busyFields.map(name => `<c:prop name="${name}"/>`).join("")}</c:comp></c:comp>`;
const data = (entry: DavEntry) => property(entry, caldav, "calendar-data")?.text || invalidDav();

export class CaldavCalendarAdapter implements CalendarAdapter {
  constructor(private readonly server: string | undefined, private readonly request: typeof fetch = fetch) {}

  authorizationUrl(): never { throw new ProviderFailure("missing_configuration", false); }
  async exchangeAuthorizationCode(): Promise<never> { return this.authorizationUrl(); }
  async refreshAccessToken(): Promise<never> { return this.authorizationUrl(); }
  async watchCalendars(): Promise<never> { return this.authorizationUrl(); }
  async stopWatch(): Promise<never> { return this.authorizationUrl(); }

  private http(credentials: string) {
    if (!this.server) throw new ProviderFailure("missing_configuration", false);
    return new CaldavHttp(this.server, credentials, this.request);
  }

  async listCalendars(credentials: string) {
    return (await discoverCalendars(this.http(credentials))).calendars;
  }

  async checkDestination(credentials: string, calendarId: string) {
    const found = (await this.listCalendars(credentials)).find(calendar => calendar.id === calendarId && calendar.accessRole === "writer");
    if (!found) throw new ProviderFailure("forbidden", false);
    return found;
  }

  async readBusy(credentials: string, input: { calendarIds: string[]; startsAt: string; endsAt: string }) {
    const http = this.http(credentials);
    const observedAt = new Date().toISOString();
    const range = `start="${calendarInstant(input.startsAt)}" end="${calendarInstant(input.endsAt)}"`;
    const intervals = await Promise.all(input.calendarIds.map(async calendarId => {
      const url = http.url(calendarId);
      const rows = await http.xml(url, "REPORT", "c:calendar-query", dataProperty(`${busyProjection}<c:expand ${range}/>`) + eventFilter(`<c:time-range ${range}/>`), "1");
      const busy = rows.flatMap(entry => {
        if (entry.status && entry.status !== 200) invalidDav();
        return events(data(entry)).filter(event => String(event.getFirstPropertyValue("status")).toUpperCase() !== "CANCELLED" && String(event.getFirstPropertyValue("transp")).toUpperCase() !== "TRANSPARENT");
      });
      const zone = busy.some(usesFloatingTime)
        ? calendarTimezone(property((await http.xml(url, "PROPFIND", "d:propfind", "<d:prop><c:calendar-timezone/></d:prop>", "0"))[0] ?? invalidDav(), caldav, "calendar-timezone")?.text)
        : undefined;
      const unique = new Map<string, BusyInterval>();
      for (const event of busy) {
        const { startAt, endAt } = eventTimes(event, zone);
        if (startAt >= input.endsAt || endAt <= input.startsAt || startAt === endAt) continue;
        unique.set(`${startAt}/${endAt}`, { calendarId, startsAt: startAt, endsAt: endAt, transparency: "opaque", deleted: false });
      }
      return [...unique.values()];
    }));
    return { intervals: intervals.flat(), observedAt };
  }

  async upsertManagedEvent(credentials: string, calendarId: string, event: ManagedCalendarEvent) {
    if (event.requestGoogleMeet) throw new ProviderFailure("meeting_creation_failed", false);
    const http = this.http(credentials), url = eventUrl(http, calendarId, event.bookingId);
    const existing = await this.readManaged(http, url, event.bookingId, event.icalUid);
    const providerEventId = eventPrefix + url.href;
    if (existing?.component.getFirstPropertyValue("x-dial-command") === event.idempotencyKey) {
      const stored = managedChange(existing.component, { bookingId: event.bookingId, providerEventId }, existing.modified) ?? invalidDav();
      return { providerEventId, providerUpdatedAt: stored.updatedAt, conferenceState: "not_requested" as const };
    }
    const { organizer } = await discoverCalendars(http);
    const updatedAt = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
    const previousSequence = existing?.component.getFirstPropertyValue("sequence");
    const sequence = existing ? (typeof previousSequence === "number" ? previousSequence : 0) + 1 : 0;
    const response = await http.send(url, "PUT", {
      headers: { "content-type": "text/calendar; charset=utf-8", ...(existing ? { "if-match": existing.etag } : { "if-none-match": "*" }) },
      body: managedFile(event, organizer, updatedAt, sequence),
    });
    const modified = Date.parse(response.headers.get("last-modified") ?? "");
    return { providerEventId, providerUpdatedAt: Number.isFinite(modified) ? new Date(Math.max(modified, Date.parse(updatedAt))).toISOString() : updatedAt, conferenceState: "not_requested" as const };
  }

  async cancelManagedEvent(credentials: string, calendarId: string, bookingId: string) {
    const http = this.http(credentials), url = eventUrl(http, calendarId, bookingId);
    const existing = await this.readManaged(http, url, bookingId);
    if (existing) await http.send(url, "DELETE", { headers: { "if-match": existing.etag } }, { missing: true });
  }

  async syncManagedEvents(credentials: string, calendarId: string, _cursor?: string, known: KnownManagedCalendarEvent[] = []) {
    const http = this.http(credentials), url = http.url(calendarId);
    const changes: ManagedCalendarChange[] = [];
    for (let offset = 0; offset < known.length; offset += 40) {
      const targets = new Map(known.slice(offset, offset + 40).map(target => [eventUrl(http, calendarId, target.bookingId).href, target]));
      const hrefs = [...targets.keys()].map(href => `<d:href>${xmlText(new URL(href).pathname)}</d:href>`).join("");
      const results = await http.xml(url, "REPORT", "c:calendar-multiget", dataProperty() + hrefs, "1");
      for (const entry of results) {
        const target = targets.get(entry.href);
        if (!target || target.providerEventId !== eventPrefix + entry.href) invalidDav();
        targets.delete(entry.href);
        if (entry.status === 404 || entry.status === 410) {
          changes.push({ ...target, kind: "deleted" });
        } else {
          if (entry.status && entry.status !== 200) invalidDav();
          const components = events(data(entry));
          if (components.length !== 1) invalidDav();
          const change = managedChange(components[0], target, property(entry, dav, "getlastmodified")?.text);
          if (!change) invalidDav();
          changes.push(change);
        }
      }
      if (targets.size) invalidDav();
    }
    return { changes, syncCursor: eventPrefix + calendarId };
  }

  async inspectManagedEvent(credentials: string, calendarId: string, target: { bookingId: string; providerEventId: string }): Promise<ManagedEventInspection> {
    const http = this.http(credentials), url = eventUrl(http, calendarId, target.bookingId);
    if (target.providerEventId !== eventPrefix + url.href) return { kind: "unresolved", code: "identity_missing" };
    const existing = await this.readManaged(http, url, target.bookingId);
    if (existing) {
      const event = managedChange(existing.component, target, existing.modified);
      return event ? { kind: "present", event } : { kind: "unresolved", code: "identity_missing" };
    }
    // The original href can disappear when a client moves or renames a resource.
    // Check the still-readable collection for the UID before affirming deletion.
    const uid = xmlText(`dial-${target.bookingId}@dial`);
    const rows = await http.xml(http.url(calendarId), "REPORT", "c:calendar-query", dataProperty()
      + eventFilter(`<c:prop-filter name="UID"><c:text-match collation="i;octet">${uid}</c:text-match></c:prop-filter>`), "1");
    for (const row of rows) {
      if (row.status && row.status !== 200) invalidDav();
      if (events(data(row)).some(event => event.getFirstPropertyValue("uid") === uid)) return { kind: "unresolved", code: "ambiguous_events" };
    }
    return { kind: "deleted", providerEventId: target.providerEventId };
  }

  private async readManaged(http: CaldavHttp, url: URL, bookingId: string, uid?: string) {
    const result = await http.send(url, "GET", undefined, { read: true, missing: true });
    if (result.status === 404 || result.status === 410) return;
    const components = events(result.body), etag = result.headers.get("etag");
    if (components.length !== 1 || !managedIdentity(components[0], bookingId, uid) || !etag || etag.startsWith("W/")) invalidDav();
    return { component: components[0], etag, modified: result.headers.get("last-modified") ?? undefined };
  }
}

function eventUrl(http: CaldavHttp, calendarId: string, bookingId: string) {
  const directory = http.url(calendarId);
  if (!directory.pathname.endsWith("/")) directory.pathname += "/";
  return http.url(`dial-${encodeURIComponent(bookingId)}.ics`, directory.href);
}
