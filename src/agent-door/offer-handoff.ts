import { z } from "zod";
import type { AppServices } from "../core/app/services";
import type { OfferedSlot } from "../core/features/booking-links/holds";
import { eventGuard, slotGuard } from "../core/features/booking-links/offer-guards";
import { privateLinkUrl } from "../core/features/booking-links/offered-times";
import { maxOfferedStarts } from "../core/features/booking-links/types";
import { currentOffer, liveGrant, offerEvent, principal } from "./offer-access";
import { nativeTool, required } from "./native-tool";
import { refusal } from "./refusals";

export type CaptureOffer = (id: string, url: string) => void;

// Request-local only. Neither the tool return value nor the approval execution
// contains the capability. Even an approved read must run again through MCP.
export function offerResponse() {
  let handoff: { id: string; url: string } | undefined;
  const capture: CaptureOffer = (id, url) => { handoff = { id, url }; };
  async function finish(request: Request, response: Response | null) {
    if (!handoff || !response?.ok || new URL(request.url).pathname !== "/mcp") return response;
    const body = await response.json() as { result?: { isError?: boolean; structuredContent?: { id?: string }; _meta: Record<string, unknown> } };
    if (body.result?.isError === false && body.result.structuredContent?.id === handoff.id)
      body.result._meta["com.runeditrun/private-booking-url"] = handoff.url;
    const headers = new Headers(response.headers);
    headers.delete("Content-Length");
    headers.set("Cache-Control", "private, no-store");
    return Response.json(body, { headers });
  }
  return { capture, finish };
}

export function handoffTool(services: AppServices, capture?: CaptureOffer) {
  return nativeTool({
    name: "dial.booking_links.handoff", title: "Retrieve a private offered-times URL",
    description: "For the creating grant only. bookableStarts lists the offered starts available at this check. Handoff reserves nothing. Selection and confirmation recheck availability. Take _meta['com.runeditrun/private-booking-url'] privately. Never log or forward it to another recipient. No dispatch.",
    scope: "dial:offer-handoff", readOnly: true, input: z.object({ id: z.string().regex(/^[0-9A-Z]{26}$/) }).strict(),
    outputSchema: {
      type: "object", required: ["id", "expiresAt", "bookableStarts", "dispatch"], additionalProperties: false,
      properties: {
        id: { type: "string" }, expiresAt: { type: "string" }, dispatch: { const: "none" },
        bookableStarts: { type: "array", items: { type: "string" }, uniqueItems: true, minItems: 1, maxItems: maxOfferedStarts },
      },
    },
    classes: ["sensitive"], clauses: ["AUTH-007", "LINK-002", "AGENT-001"],
    target: args => ({ kind: "booking_link", id: String(args.id) }),
    authorize: async (args, ctx) => { await currentOffer(services, ctx, args); },
    classify: () => [{ class: "sensitive", facts: { measure: 1, kind: "private booking capability" } }],
    async run(args, ctx) {
      const { link, bound, state } = await currentOffer(services, ctx, args);
      if (state !== "active") throw refusal(state === "used" ? "link_used" : state === "expired" ? "link_expired" : "not_found");
      const profile = required(await services.hostProfile.getProfile(await services.eventTypes.getEventType(link.eventTypeId)));
      const { event, host } = await offerEvent(services, ctx, link.eventTypeId, profile.id, bound.revision);
      const token = required(await services.bookingLinks.handoff(principal(ctx), link.id));
      const resolved = await services.bookingLinks.resolve(event.slug, token);
      if (resolved?.kind !== "active" || resolved.event.id !== event.id || resolved.event.bookingLink?.id !== link.id ||
          resolved.event.bookingLink.kind !== "single_use" || !resolved.event.bookingLink.offeredStarts) throw refusal("not_found");

      // Only a definitively unavailable start can be dropped. A failed calendar
      // read cannot establish the set of choices on the recipient's link.
      const slots = JSON.parse(required(link.offeredSlotsJson)) as OfferedSlot[];
      const verified: OfferedSlot[] = [];
      for (const slot of slots) {
        const selection = await services.availability.verifyResolvedPublicSelection(host, resolved.event, slot.startAt, new Date(ctx.now()));
        if (selection.kind === "slot_invalid") continue;
        if (selection.kind !== "valid") throw refusal(selection.kind);
        if (selection.slot.endAt !== slot.endAt) throw refusal("slot_invalid");
        verified.push(slot);
      }
      // Recheck the ledger and authority together after the fresh busy reads.
      // One statement per start keeps the batch within D1's parameter limit.
      const checks = await Promise.all(verified.map(async slot => {
        const check = await slotGuard(ctx.db, event, host.timezone, slot, link.id);
        return ctx.db.prepare(`SELECT 1 WHERE ${check.sql}`).bind(...check.params);
      }));
      const guard = eventGuard(event, { host, admission: liveGrant(ctx) });
      const restrictions = required(await services.bookingLinks.restrictions(bound));
      const authority = ctx.db.prepare(`SELECT 1 FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id
        WHERE l.id=? AND t.token_hash=? AND l.consumed_at IS NULL AND l.revoked_at IS NULL
          AND l.event_type_id=? AND l.kind='single_use' AND l.offered_slots_json=?
          AND l.expires_at=? AND l.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
          AND ${guard.sql} AND ${restrictions.sql}`)
        .bind(link.id, link.tokenHash, event.id, link.offeredSlotsJson, link.expiresAt, ...guard.params, ...restrictions.params);
      const [access, ...current] = await ctx.db.batch([authority, ...checks]);
      required(access.results[0]);
      const bookableStarts = verified.filter((_, i) => current[i].results.length).map(slot => slot.startAt);
      if (!bookableStarts.length) throw refusal("slot_invalid");
      required(capture)(link.id, privateLinkUrl(ctx.origin, host.handle, event.slug, token));
      return { result: { id: link.id, expiresAt: link.expiresAt, bookableStarts, dispatch: "none" } };
    },
  });
}
