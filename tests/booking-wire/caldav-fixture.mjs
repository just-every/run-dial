import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const root = "/dav/";
const collection = name => `${root}calendars/${name}/`;
const calendarNames = ["bookings", "conflicts", "other"];
const xml = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const property = (name, value) => `<${name}>${value}</${name}>`;
const status = value => property("d:status", `HTTP/1.1 ${value}`);
const entry = (href, props) => property("d:response", property("d:href", xml(href)) +
  (props ? property("d:propstat", property("d:prop", props) + status("200 OK")) : status("404 Not Found")));
const multistatus = rows => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${rows.join("")}</d:multistatus>`;

export async function createCaldavFixture(port) {
  const events = new Map(), writes = [];
  const passwords = [randomUUID(), randomUUID()];
  let validPassword = passwords[0], reportCount = 0, losePutResponse = false;
  const add = (path, body) => {
    const event = { path, body, etag: `"${randomUUID()}"`, modified: new Date().toUTCString() };
    events.set(path, event);
    return event;
  };
  const calendarEntry = (name, index) => entry(collection(name), `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
    <d:displayname>${["Dial bookings", "External conflicts", "Other writable"][index]}</d:displayname>
    <d:current-user-privilege-set><d:privilege><d:read/></d:privilege>${name === "conflicts" ? "" : "<d:privilege><d:write/></d:privilege>"}</d:current-user-privilege-set>`);
  const calendarData = event => entry(event.path, property("d:getlastmodified", event.modified) + property("c:calendar-data", xml(event.body)));
  const server = createServer(async (request, response) => {
    const { method, headers } = request;
    const url = new URL(request.url, "http://127.0.0.1");
    const path = url.pathname;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString("utf8");
    const send = (code, content = "", headers = {}) => { response.writeHead(code, headers); response.end(content); };
    if (path === "/fixture") {
      if (method === "GET") return send(200, JSON.stringify({ managed: [...events.values()].filter(event => event.path.startsWith(collection("bookings"))), writes, reportCount }));
      const intervention = JSON.parse(body);
      if (intervention.action === "lose-put") losePutResponse = true;
      if (intervention.action === "rotate") validPassword = passwords[1];
      if (intervention.action === "external-delete") events.delete(intervention.path);
      if (intervention.action === "external-event") add(collection("conflicts") + intervention.id + ".ics", intervention.ics);
      return send(204);
    }
    if (headers.authorization !== "Basic " + Buffer.from(`host@example.test:${validPassword}`).toString("base64")) return send(401);
    const dav = rows => send(207, multistatus(rows), { "content-type": "application/xml" });
    if (method === "PROPFIND") {
      if (path === "/dav/entry") return send(301, "", { location: root });
      if (path === root) return dav([entry(root, "<d:current-user-principal><d:href>/dav/principal/</d:href></d:current-user-principal>")]);
      if (path === "/dav/principal/") return dav([entry(path, "<c:calendar-home-set><d:href>/dav/calendars/</d:href></c:calendar-home-set><c:calendar-user-address-set><d:href>mailto:host@example.test</d:href></c:calendar-user-address-set>")]);
      if (path === collection("conflicts") && body.includes("calendar-timezone")) {
        const zone = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VTIMEZONE", "TZID:Fixture/West", "BEGIN:STANDARD",
          "DTSTART:19700101T000000", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0500", "END:STANDARD", "END:VTIMEZONE", "END:VCALENDAR"].join("\r\n");
        return dav([entry(path, property("c:calendar-timezone", xml(zone)))]);
      }
      if (path === "/dav/calendars/" && headers.depth === "1") return dav(calendarNames.map(calendarEntry));
      return send(404);
    }
    const inCalendar = [...events.values()].filter(event => event.path.startsWith(path));
    if (method === "REPORT" && calendarNames.some(name => path === collection(name))) {
      if (body.includes("c:calendar-multiget")) {
        reportCount++;
        const hrefs = [...body.matchAll(/<d:href>([^<]+)<\/d:href>/gu)].map(match => match[1]);
        return dav(hrefs.map(href => events.has(href) ? calendarData(events.get(href)) : entry(href)));
      }
      if (body.includes("c:calendar-query")) {
        const uid = /<c:text-match[^>]*>([^<]+)</u.exec(body)?.[1];
        if (!uid && !(body.includes("<c:expand ") && body.includes("<c:time-range "))) return send(400);
        return dav(inCalendar.filter(event => !uid || event.body.includes(`UID:${uid}`)).map(calendarData));
      }
    }
    if (calendarNames.some(name => path.startsWith(collection(name))) && path.endsWith(".ics")) {
      const existing = events.get(path);
      if (method === "GET") return existing ? send(200, existing.body, { etag: existing.etag, "last-modified": existing.modified }) : send(404);
      if (method === "PUT") {
        if (existing ? headers["if-match"] !== existing.etag : headers["if-none-match"] !== "*") return send(412);
        writes.push({ method, path });
        const event = add(path, body);
        if (losePutResponse) {
          losePutResponse = false;
          return send(503);
        }
        return send(existing ? 204 : 201, "", { etag: event.etag, "last-modified": event.modified });
      }
      if (method === "DELETE") {
        if (!existing) return send(404);
        if (headers["if-match"] !== existing.etag) return send(412);
        writes.push({ method, path });
        events.delete(path);
        return send(204);
      }
    }
    return send(404);
  });
  await new Promise((done, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", done); });
  return { origin: `http://127.0.0.1:${server.address().port}`, passwords, close: () => new Promise(done => { server.close(done); server.closeAllConnections(); }) };
}
