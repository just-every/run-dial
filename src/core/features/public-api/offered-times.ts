import { Hono } from "hono";
import { createBookingLink, minimumSpacing, offeredTimes, overlappingTimes } from "../booking-links";
import { validate } from "../../shared/validation";
import { eventAllowed, idempotent, page, refusal, type ApiEnvironment } from "./support";
import { offeredTimesInput } from "./request-schemas";

export const offeredTimeRoutes = new Hono<ApiEnvironment>()
  .get("/api/v1/offered-times/events", async c => {
    const credential = c.get("apiCredential");
    if (!credential.hostId) return refusal(c, 403, "host_required", "Choose one host for this connection.");
    const events = [];
    for (const event of await c.get("services").eventTypes.listEventTypes()) {
      if (event.status === "published" && !event.requestOnly && await eventAllowed(c, credential, event.id)) {
        events.push({ id: event.id, title: event.title, minimumSpacingMinutes: minimumSpacing(event) });
      }
    }
    return page(c, events);
  })
  .post("/api/v1/offered-times", validate("json", offeredTimesInput), async c => {
    const credential = c.get("apiCredential");
    if (!credential.hostId) return refusal(c, 403, "host_required", "Choose one host for this connection.");
    const input = c.req.valid("json");
    const event = await c.get("services").eventTypes.getEventType(input.eventTypeId);
    if (event?.status !== "published" || event.requestOnly || !await eventAllowed(c, credential, event.id)) {
      return refusal(c, 404, "event_not_available", "Choose an available event type.");
    }
    if (overlappingTimes(event, input.offeredStarts)) {
      return refusal(c, 400, "overlapping_times", "Choose times that leave room for the meeting and its buffers.");
    }
    return idempotent(c, input, async () => {
      const response = await createBookingLink(c, offeredTimes(input.eventTypeId, input.offeredStarts));
      const body = await response.json() as { id?: string };
      // An idempotency receipt must never persist the private booking URL.
      return { status: response.status, body, replayBody: response.ok ? { id: body.id, linkShown: false } : body };
    });
  });
