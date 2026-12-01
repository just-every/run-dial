import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { bootstrapTestOwner, confirmAuthLink, readTestMail } from "../auth-client.mjs";
import { containsPersonal } from "../erasure/scan.mjs";

const origin = process.env.DIAL_REVIEW_ORIGIN;
const activity = "/api/app/audit/activity";
const settings = "/app/settings";

const call = (path, { body, cookie, credential, key, headers, method = body === undefined ? "GET" : "POST" } = {}) => fetch(origin + path, {
  method, redirect: "manual", headers: {
    Origin: origin,
    ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(cookie ? { Cookie: cookie } : {}),
    ...(credential ? { Authorization: `Bearer ${credential}`, "Idempotency-Key": `dial-activity-${key}` } : {}),
    ...headers,
  },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
});

async function json(path, options, status = 200) {
  const response = await call(path, options);
  assert.equal(response.status, status, `${options?.method ?? (options?.body ? "POST" : "GET")} ${path.split("?")[0]}`);
  return response.json();
}

function session(response) {
  assert.equal(response.status, 303);
  return response.headers.get("set-cookie").split(";")[0];
}

async function signIn(email) {
  const messages = await readTestMail(origin);
  const link = messages.find(message => message.to.includes(email))?.text.match(/https?:\/\/[^\s<>]+\/auth\/confirm\?token=[^\s<>]+/)?.[0];
  assert.ok(link, "native invitation or sign-in mail was delivered to this operator");
  const cookie = session(await confirmAuthLink(link));
  const replay = await confirmAuthLink(link);
  assert.equal(replay.status, 400, "redeeming a link again does not sign in");
  return cookie;
}

const startedAt = Date.now();
const ownerLabel = "Test operator";
const owner = session(await bootstrapTestOwner(origin));
const fixture = await json("/__fixtures/setup", { body: {} });
const ownerId = (await json("/api/app/session", { cookie: owner })).operator.id;
const { links } = await json("/api/app/host-setup", { cookie: owner });
const canonicalLink = links.find(link => link.eventTypeId === fixture.eventId);
assert.ok(canonicalLink, "the fixture offers a public booking link");
await json(`/api/app/event-types/${fixture.eventId}/copy-report`, {
  cookie: owner, body: { url: canonicalLink.url }, headers: { "X-Dial-Copy-Report": "1" },
});
assert.equal((await json("/api/app/host-setup/complete", { cookie: owner, body: {} })).kind, "completed");
const duplicate = async () => json(`/api/app/event-types/${fixture.eventId}/duplicate`, { cookie: owner, body: {} }, 201);
const event = await duplicate();
const publish = `/api/app/event-types/${event.id}/publish`;
await json(publish, { cookie: owner, body: {} });
await json(publish, { cookie: owner, body: {} });
const requestEvent = await duplicate();
const open = `/api/app/event-types/${requestEvent.id}/open-requests`;
await json(open, { cookie: owner, body: {} });
await json(open, { cookie: owner, body: {} }, 409);

const credential = await json("/api/app/api-credentials", { cookie: owner, body: {
  name: "Synthetic workflow integration", scopes: ["workflows:manage"], expiresAt: new Date(Date.now() + 86400000).toISOString(),
} }, 201);
const write = (path, key, method, body) => ({ path, options: { credential: credential.secret, key, method, body } });
async function workflowChange({ path, options }, status) {
  const first = await json(path, options, status);
  const replay = await call(path, options);
  assert.equal(replay.status, status);
  assert.equal(replay.headers.get("idempotent-replay"), "true");
  assert.deepEqual(await replay.json(), first);
  return first;
}
const privateWorkflowText = "Synthetic workspace audit workflow content";
const workflow = await workflowChange(write("/api/v1/workflows", "create", "POST", {
  name: "Synthetic activity workflow", eventTypeId: fixture.eventId, subject: "Synthetic welcome", text: privateWorkflowText,
}), 201);
const workflowPath = `/api/v1/workflows/${workflow.id}`;
const enabled = await workflowChange(write(workflowPath, "enable", "PATCH", { enabled: true }), 200);
assert.deepEqual(await workflowChange(write(workflowPath, "already-enabled", "PATCH", { enabled: true }), 200), enabled,
  "a separate request that leaves the workflow unchanged preserves its revision and adds no activity");
await workflowChange(write(workflowPath, "remove", "DELETE"), 200);
await json(workflowPath, { credential: credential.secret, key: "remove-again", method: "DELETE" });

const email = ["synthetic-activity-invitee", "example.test"].join("@");
const name = "Synthetic private activity invitee", answer = "Synthetic private activity answer";
const week = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
const eventPath = "/api/public/book/dial-host/intro";
const eventInfo = await json("/api/public/events/dial-host/intro");
const { slots } = await json(`${eventPath}/availability?week=${week}`);
const startAt = slots[0].startAt;
const selection = await json(eventPath + "/selection", { body: { startAt, inviteeTimezone: "UTC" } }, 201);
const booking = await json(eventPath + "/confirm", { body: {
  nonce: selection.nonce, startAt, inviteeTimezone: "UTC", name, email, answers: { [eventInfo.eventType.questions[0].key]: answer },
} }, 201);
const bookingPath = `/api/app/bookings/${booking.bookingReference}`;
assert.equal((await call(bookingPath, { cookie: owner, method: "DELETE" })).status, 202);
assert.ok([202, 404].includes((await call(bookingPath, { cookie: owner, method: "DELETE" })).status));

const adminEmail = "synthetic-activity-admin@example.test";
const { operator: admin } = await json("/api/app/api-administrators", { cookie: owner, body: { email: adminEmail } }, 201);
const adminCookie = await signIn(adminEmail);
const memberEmail = "synthetic-activity-member@example.test";
const { operator: member } = await json("/api/app/api-administrators", { cookie: owner, body: { email: memberEmail } }, 201);
await signIn(memberEmail);
await json(`/api/app/operators/${member.id}/api-role`, { cookie: owner, body: { role: "member" } });
await json("/auth/magic-link", { body: { email: memberEmail } }, 202);
const memberCookie = await signIn(memberEmail);
for (const path of [activity, activity + ".csv", settings]) {
  const denied = await call(path, { cookie: memberCookie });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error.code, "role_forbidden");
}
assert.equal((await call(activity)).status, 401);
assert.equal((await call(activity + ".csv")).status, 401);
assert.equal((await call("/api/app/operators", { cookie: adminCookie })).status, 403);
assert.equal((await call("/app", { cookie: adminCookie })).status, 403);
for (const address of ["/", "/setup"]) {
  const landing = await call(address, { cookie: adminCookie });
  assert.equal(landing.status, 302, `admin landing from ${address}`);
  assert.equal(landing.headers.get("location"), settings);
}

const entries = await json(activity, { cookie: owner });
assert.deepEqual(await json(activity, { cookie: adminCookie }), entries, "both authorized roles read the same workspace log");
const actions = [
  ["signed_in", "operator", ownerId, "workspace", null],
  ["signed_in", "operator", admin.id, "workspace", null],
  ["signed_in", "operator", member.id, "workspace", null],
  ["signed_in", "operator", member.id, "workspace", null],
  ["event_published", "operator", ownerId, "event_type", event.id],
  ["requests_opened", "operator", ownerId, "event_type", requestEvent.id],
  ["workflow_created", "api_credential", credential.credential.id, "workflow", workflow.id],
  ["workflow_updated", "api_credential", credential.credential.id, "workflow", workflow.id],
  ["workflow_removed", "api_credential", credential.credential.id, "workflow", workflow.id],
  ["erased", "operator", ownerId, "booking", null],
];
const actual = entries.map(row => [row.action, row.actorType, row.actorId, row.subjectKind, row.subjectId]);
assert.deepEqual(actual.map(row => JSON.stringify(row)).sort(), actions.map(row => JSON.stringify(row)).sort());
assert.equal(new Set(entries.map(row => row.id)).size, entries.length);
assert.equal(entries.find(row => row.action === "erased").actorLabel, null);
assert.ok(entries.every(row => Date.parse(row.happenedAt) >= startedAt && Date.parse(row.happenedAt) <= Date.now()));
assert.deepEqual(entries.map(row => row.happenedAt), entries.map(row => row.happenedAt).sort().reverse());

const csvResponse = await call(activity + ".csv", { cookie: owner });
assert.equal(csvResponse.status, 200);
assert.match(csvResponse.headers.get("cache-control"), /private.*no-store/);
const csv = await csvResponse.text();
const fields = ["id", "actorType", "actorId", "happenedAt", "action", "subjectKind", "subjectId", "actorLabel"];
assert.deepEqual(csv.trimEnd().split("\r\n").map(row => row.slice(1, -1).split('","')),
  [fields, ...entries.map(entry => fields.map(field => entry[field] ?? ""))]);
assert.equal(await (await call(activity + ".csv", { cookie: adminCookie })).text(), csv);
const privateValues = [email, name, answer, booking.bookingReference, booking.manageUrl, selection.nonce, privateWorkflowText, credential.secret];
assert.equal(containsPersonal([entries, csv], privateValues), false, "activity omits invitee data, workflow content and capabilities");

const browser = await chromium.launch({ headless: true, args: ["--use-mock-keychain", "--password-store=basic"] });
try {
  for (const [cookie, isAdmin] of [[owner, false], [adminCookie, true]]) {
    const context = await browser.newContext({ viewport: { width: isAdmin ? 390 : 1440, height: 900 } });
    try {
      await context.addCookies([{ name: cookie.slice(0, cookie.indexOf("=")), value: cookie.slice(cookie.indexOf("=") + 1), url: origin }]);
      const page = await context.newPage();
      assert.equal((await page.goto(origin + (isAdmin ? "/setup" : settings))).status(), 200);
      assert.equal(new URL(page.url()).pathname, settings);
      await page.locator('[data-operator-ready="true"]').waitFor();
      await page.getByRole("heading", { name: "Workspace activity", exact: true }).waitFor();
      const log = page.getByRole("table", { name: "Workspace activity entries" });
      assert.equal(await log.getByRole("row").count(), entries.length + 1);
      for (const label of ["Published an event type", "Opened an event type for requests", "Created a workflow", "Updated a workflow", "Removed a workflow", "Erased personal data"]) {
        assert.equal(await log.getByText(label, { exact: true }).count(), 1);
      }
      assert.equal(await log.getByText("Signed in", { exact: true }).count(), 4);
      assert.equal(await log.getByText("Booking (anonymized)", { exact: true }).count(), 1);
      assert.equal(await log.getByText(ownerLabel, { exact: true }).count(), 3);
      assert.equal(await log.getByText(`Operator ${ownerId}`, { exact: true }).count(), 1);
      assert.equal(await log.getByText("Synthetic workflow integration (API credential)", { exact: true }).count(), 3);
      assert.deepEqual(await log.locator("time").evaluateAll(times => times.map(time => time.dateTime)), entries.map(row => row.happenedAt));
      assert.equal(containsPersonal(await log.innerText(), privateValues), false);
      if (isAdmin) assert.equal(await page.getByRole("heading", { name: "Google Calendar", exact: true }).count(), 0);
      const filename = page.waitForEvent("download");
      await page.getByRole("link", { name: "Download CSV", exact: true }).click();
      const download = await filename;
      assert.equal(download.suggestedFilename(), "dial-workspace-activity.csv");
      let downloaded = "";
      for await (const chunk of await download.createReadStream()) downloaded += chunk.toString();
      assert.equal(downloaded, csv);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }

console.log("ADMIN-002: native sign-ins, publication, workflow writes and erasure appeared once in Settings and CSV for owners and admins. A signed-in member received 403 from all three doors.");
