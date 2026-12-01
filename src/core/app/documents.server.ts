import { privateRequestServices, nativeRequestSession, deferPrivateRead } from "./private-request.server";
import { readWorkspaceReads } from "./workspace-reads.server";
import { installPublicOrigin } from "../shared/public-origin";
import { env } from "cloudflare:workers";
import { getRequest } from "@tanstack/react-start/server";
import { redirect } from "@tanstack/react-router";
import { createApp } from "./hono";
import { createServices } from "./services";
import type { AppBindings } from "./bindings";
import { parseRuntimeEnvironment } from "../shared/runtime-env";
import { routingId } from "../features/routing/types";
import { canReadEmbedDocument } from "./embed-document-policy";
import { bookingLookFrom, publicLookStatement, type BookingLook } from "../features/site-look";

const bindings = () => env as unknown as AppBindings;

/** The credentials workspace gets no owner shell, profile or workspace reads. */
export async function requireApiAccessPage() {
  const bound = bindings();
  const runtime = parseRuntimeEnvironment(bound);
  const services = privateRequestServices(bound) ?? createServices(bound.DB, runtime, bound.ASSETS, { files: bound.FILES });
  const session = await nativeRequestSession(getRequest(), services.operators.auth);
  if (!session) throw redirect({ to: "/signin" });
  const role = session.operator.role;
  if (role !== "admin" && role !== "owner") {
    throw new Response(null, { status: 403, headers: { "cache-control": "no-store" } });
  }
  if (role === "owner" && !await services.hostSetup.completion()) throw redirect({ to: "/setup" });
}

export async function readPrivateShell(setup = false, path = "/app") {
  const bound = bindings();
  const runtime = parseRuntimeEnvironment(bound);
  const services = privateRequestServices(bound) ?? createServices(bound.DB, runtime, bound.ASSETS, { files: bound.FILES });
  const request = getRequest();
  const nativeSession = await nativeRequestSession(request, services.operators.auth);
  if (!nativeSession) throw redirect({ to: "/signin" });
  // Scoped workspace documents ship with OPER-001. Lower roles must not receive
  // direct service reads while their native import API permission is available.
  if(nativeSession.operator.role!=='owner')throw new Response(JSON.stringify({error:{code:'role_forbidden'}}),{status:403,headers:{'content-type':'application/json','cache-control':'no-store'}});
  const session = { id: nativeSession.operator.id, email: nativeSession.operator.email, sessionId: nativeSession.id, expiresAt: new Date(nativeSession.expiresAt).toISOString() };
  const eventId = !setup && /^\/app\/event-types\/([0-9A-Z]{26})$/.exec(new URL(path, runtime.APP_URL).pathname)?.[1];
  // An authenticated, independent event read can overlap the setup query.
  if (eventId) deferPrivateRead(services.eventTypes.getEventType(eventId));
  const completed = await services.hostSetup.completion();
  if (setup && completed) throw redirect({ to: "/app" });
  if (!setup && !completed) throw redirect({ to: "/setup" });
  const canInspectArchive = nativeSession.kind === "native" && nativeSession.operator.role === "owner";
  const profile = await services.hostProfile.getProfile();
  const pending = setup ? Promise.resolve({}) : readWorkspaceReads(path, request, bound, runtime, services, session, canInspectArchive);
  // Initial documents can send their head while fresh native reads finish.
  // Client navigation still waits for the populated destination before replacing it.
  const document = !setup && /^\/app(\/|$)/.test(new URL(request.url).pathname);
  const reads = document ? deferPrivateRead(pending) : await pending;
  return {
    reads,
    profile,
    operator: session,
    canInspectArchive,
    publicOrigin: installPublicOrigin(runtime.APP_URL),
    editorConfigured: Boolean(runtime.RER_MANAGEMENT_ORIGIN || runtime.RER_INSTALLATION_ID),
  };
}

export async function readPublicDocument(path: string): Promise<{ status: number; payloadJson: string | null; bookingLook?: BookingLook }> {
  const url = new URL(path, "http://dial.invalid");
  if (url.origin !== "http://dial.invalid") throw new Error("Invalid document path");
  if ((url.pathname === "/embed" || url.pathname.startsWith("/embed/")) && !await canReadEmbedDocument(url, publicServices().embeds)) {
    return { status: 404, payloadJson: null };
  }
  const pieces = url.pathname.split("/").filter(Boolean);
  const booking = pieces[0] === "book" || pieces[0] === "embed" || pieces[0] === "manage";
  let endpoint: string | undefined;
  if (url.pathname === "/") endpoint = "/api/public/home/profile";
  else if (pieces[0] === "routing" && pieces.length === 2) {
    const id = routingId.safeParse(pieces[1]);
    const form = id.success ? await publicServices().routing.presentation(id.data) : undefined;
    return form ? { status: 200, payloadJson: JSON.stringify(form) } : { status: 404, payloadJson: null };
  }
  else if (["book", "embed"].includes(pieces[0]) && pieces.length >= 2 && pieces.length <= 4) {
    const [, handle, slug, step] = pieces;
    if (pieces[0] === "embed" && handle === "manage" && !step) endpoint = `/api/public/manage/${encodeURIComponent(slug)}`;
    else if (!slug) endpoint = `/api/public/profiles/${encodeURIComponent(handle)}`;
    else if (step === "details") endpoint = `/api/public/book/${encodeURIComponent(handle)}/${encodeURIComponent(slug)}/selection?${url.searchParams}`;
    else if (step === "confirmed") {
      const result = await publicServices().bookings.getPublicConfirmation({ handle, slug, token: url.searchParams.get("token") ?? "" });
      return result.kind === "found"
        ? { status: 200, payloadJson: JSON.stringify(result.booking), bookingLook: await readBookingLook(bindings().DB) }
        : { status: result.kind === "expired" ? 410 : 404, payloadJson: null };
    } else if (!step || step === "request") endpoint = `/api/public/events/${encodeURIComponent(handle)}/${encodeURIComponent(slug)}${url.searchParams.has("link") ? `?link=${encodeURIComponent(url.searchParams.get("link")!)}` : ""}`;
  } else if (pieces[0] === "poll" && pieces.length === 2) endpoint = `/api/public/polls/${encodeURIComponent(pieces[1])}?${url.searchParams}`;
  else if (pieces[0] === "intake" && pieces.length === 2) endpoint = `/api/public/routing/${encodeURIComponent(pieces[1])}/form`;
  else if (pieces[0] === "manage" && pieces[1] === "calendar" && pieces.length === 4 && ["reschedule", "cancel"].includes(pieces[2])) endpoint = `/api/public/manage/calendar/${pieces[2]}/${encodeURIComponent(pieces[3])}`;
  else if (pieces[0] === "manage" && pieces[1] === "invite" && pieces.length === 3) endpoint = `/api/public/manage/invite/${encodeURIComponent(pieces[2])}`;
  else if (pieces[0] === "manage" && pieces.length === 2) endpoint = `/api/public/manage/${encodeURIComponent(pieces[1])}`;
  if (!endpoint) return { status: 200, payloadJson: null };
  const bound = bindings();
  const origin = parseRuntimeEnvironment(bound).APP_URL;
  const app = createApp();
  if (pieces[0] === "book" && pieces[1] === "team" && pieces.length === 3) {
    const team = await app.fetch(new Request(new URL(`/api/public/teams/${pieces[2]}`, origin)), bound);
    if (team.status !== 404) return { status: team.status, payloadJson: team.ok ? await team.text() : null };
    // If the host already uses the personal handle "team", its direct event paths still work.
  }
  const response = await app.fetch(new Request(new URL(endpoint, origin)), bound);
  // HOME-001: the landing renders without a host profile; a 404 there only means no booking-profile link.
  if (url.pathname === "/" && response.status === 404) return { status: 200, payloadJson: null };
  if (!response.ok) return { status: pieces[0] === "intake" && response.status === 400 ? 404 : response.status, payloadJson: null };
  const [payloadJson, bookingLook] = await Promise.all([response.text(), booking ? readBookingLook(bound.DB) : undefined]);
  return { status: response.status, payloadJson, bookingLook };
}

async function readBookingLook(db: D1Database): Promise<BookingLook> {
  return bookingLookFrom(await publicLookStatement(db).all());
}

function publicServices() { const bound = bindings(); return createServices(bound.DB, parseRuntimeEnvironment(bound), bound.ASSETS, { files: bound.FILES }); }
