import type { CaldavHttp } from "./caldav-http";
import { caldav, child, dav, invalidDav, property, type DavEntry } from "./caldav-xml";
import { ProviderFailure, type GoogleCalendarDescriptor } from "./types";

const principalProperties = "<d:current-user-principal/><c:calendar-home-set/><c:calendar-user-address-set/>";
const calendarProperties = "<d:resourcetype/><d:displayname/><d:current-user-privilege-set/><c:supported-calendar-component-set/>";
const requestProperties = (properties: string) => `<d:prop>${properties}</d:prop>`;
const href = (entry: DavEntry, namespace: string, tag: string) =>
  property(entry, namespace, tag)?.children.find(element => element.name === dav + "href")?.text.trim();

function descriptor(entry: DavEntry): GoogleCalendarDescriptor | undefined {
  const type = property(entry, dav, "resourcetype");
  if (!type || !child(type, caldav, "calendar")) return;
  const supported = property(entry, caldav, "supported-calendar-component-set");
  if (supported && !supported.children.some(component => component.name === caldav + "comp" && component.attributes.name === "VEVENT")) return;
  const role = property(entry, dav, "current-user-privilege-set")?.children
    .filter(node => node.name === dav + "privilege").flatMap(node => node.children.map(privilege => privilege.name)) ?? [];
  const writable = ["all", "write"].some(name => role.includes(dav + name))
    || ["write-content", "bind", "unbind"].every(name => role.includes(dav + name));
  const name = property(entry, dav, "displayname")?.text.trim().slice(0, 200);
  return { id: entry.href, name, primary: false, conferenceCapable: false, accessRole: writable ? "writer" : !role.length || role.includes(dav + "read") ? "reader" : "none" };
}

export async function discoverCalendars(http: CaldavHttp) {
  const initial = await http.xml(http.url(http.server), "PROPFIND", "d:propfind", requestProperties(principalProperties + calendarProperties), "0", true);
  if (initial.length !== 1 || initial[0].status && initial[0].status !== 200) invalidDav();
  const entry = initial[0];
  const direct = descriptor(entry);
  const principal = href(entry, dav, "current-user-principal");
  const home = href(entry, caldav, "calendar-home-set");
  let account = entry;
  if (principal && !home && !direct) {
    const found = await http.xml(http.url(principal, entry.href), "PROPFIND", "d:propfind", requestProperties(principalProperties), "0");
    if (found.length !== 1 || found[0].status && found[0].status !== 200) invalidDav();
    account = found[0];
  }
  const address = href(account, caldav, "calendar-user-address-set");
  let organizer: string | undefined;
  if (address?.startsWith("mailto:")) {
    const value = decodeURIComponent(address.slice(7));
    if (/^[^\s@]+@[^\s@]+$/u.test(value)) organizer = value;
  }
  if (direct) return { calendars: [direct], organizer };
  const calendarHome = href(account, caldav, "calendar-home-set");
  const collections = await http.xml(http.url(calendarHome || entry.href, account.href), "PROPFIND", "d:propfind", requestProperties(calendarProperties), "1");
  const calendars = collections.flatMap(item => {
    if (item.status && item.status !== 200) invalidDav();
    const calendar = descriptor(item);
    return calendar && calendar.accessRole !== "none" ? [calendar] : [];
  });
  if (!calendars.length) throw new ProviderFailure("forbidden", false);
  return { calendars, organizer };
}
