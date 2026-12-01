import { callback, request, signIn, workspaceOrigin } from "./connection.js";
import { copyLinks, offerLinks } from "./clipboard.js";

const el = id => document.getElementById(id);
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const formatter = new Intl.DateTimeFormat(undefined, { timeZone: zone, weekday: "short", month: "short",
  day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset" });
const label = start => formatter.format(new Date(start));
let session, events = [], links = [], busy = false;
const selected = () => [...el("times").querySelectorAll("input:checked")].map(input => input.value).sort();
const currentEvent = () => events.find(event => event.id === el("event").value);

function updateControls() {
  const starts = selected();
  const spacing = currentEvent()?.minimumSpacingMinutes * 60000;
  for (const input of el("times").querySelectorAll("input")) {
    input.disabled = busy || (!input.checked && (starts.length === 3
      || starts.some(start => Math.abs(Date.parse(start) - Date.parse(input.value)) < spacing)));
  }
  el("create").disabled = busy || starts.length !== 3;
  for (const id of ["event", "week", "switch", "another", "copy", "refresh"]) el(id).disabled = busy;
  el("connect").querySelector("button").disabled = busy;
}

async function disconnect() {
  await chrome.storage.session.remove("session");
  session = undefined; events = []; links = [];
  for (const id of ["event", "times", "links"]) el(id).replaceChildren();
  el("offer").hidden = true; el("connect").hidden = false;
}

async function run(task) {
  if (busy) return;
  busy = true; updateControls(); el("status").textContent = "";
  try { await task(); }
  catch (error) {
    if (error.status === 401) await disconnect();
    el("status").textContent = error.message;
  } finally { busy = false; updateControls(); }
}

async function loadTimes() {
  el("times").replaceChildren();
  if (!currentEvent()) { el("status").textContent = "Publish a bookable event for this host to offer times."; return; }
  const query = new URLSearchParams({ eventTypeId: currentEvent().id });
  if (el("week").value) query.set("week", el("week").value);
  el("status").textContent = "Checking availability…";
  const data = await request(session, "/api/v1/availability?" + query);
  el("week").value = data.week;
  for (const { startAt } of data.slots) {
    const row = document.createElement("label"), input = document.createElement("input");
    input.type = "checkbox"; input.value = startAt;
    row.append(input, label(startAt)); el("times").append(row);
  }
  el("status").textContent = data.slots.length ? "Times shown in " + zone + "." : "No open times. Choose another week.";
}

async function showPicker() {
  el("connect").hidden = true; el("offer").hidden = false;
  el("result").hidden = true; el("picker").hidden = false;
  el("links").replaceChildren(); links = [];
  el("event").replaceChildren(); el("times").replaceChildren(); events = [];
  let cursor;
  do {
    const query = new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) });
    const page = await request(session, "/api/v1/offered-times/events?" + query);
    events.push(...page.data); cursor = page.nextCursor;
  } while (cursor);
  el("event").replaceChildren(...events.map(event => new Option(event.title, event.id)));
  await loadTimes();
}

async function copy() {
  try {
    await copyLinks(links);
    el("status").textContent = "Copied three held times. Paste them into your message.";
  } catch {
    el("status").textContent = "Your times are held. Select and copy the links below, or use Copy again.";
  }
}

el("connect").onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    const origin = workspaceOrigin(el("workspace").value), clientId = el("client").value.trim();
    await chrome.storage.local.set({ origin, clientId });
    session = await signIn(origin, clientId);
    await showPicker();
  });
};
el("event").onchange = el("week").onchange = el("refresh").onclick = () => void run(loadTimes);
el("times").onchange = updateControls;
el("picker").onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    const starts = selected();
    if (starts.length !== 3) throw new Error("Choose three available times.");
    const offer = await request(session, "/api/v1/offered-times", { method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ eventTypeId: currentEvent().id, offeredStarts: starts }) });
    links = offerLinks(offer.url, starts, label, session.origin);
    el("links").replaceChildren(...links.map(link => {
      const item = document.createElement("li"); item.append(link); return item;
    }));
    el("result").hidden = false; el("picker").hidden = true;
    await copy();
  });
};
el("another").onclick = () => void run(showPicker);
el("copy").onclick = () => void run(copy);
el("switch").onclick = () => void run(disconnect);
el("callback").value = callback;

void run(async () => {
  const saved = await chrome.storage.local.get(["origin", "clientId"]);
  el("workspace").value = saved.origin ?? ""; el("client").value = saved.clientId ?? "";
  ({ session } = await chrome.storage.session.get("session"));
  if (session) await showPicker();
  else el("connect").hidden = false;
});
