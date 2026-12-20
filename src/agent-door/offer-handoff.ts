import { z } from "zod";
import type { AppServices } from "../core/app/services";
import { offerableEvent } from "../core/features/booking-links/prospect";
import { privateLinkUrl } from "../core/features/booking-links/offered-times";
import { currentOffer, liveGrant, offerEvent, principal } from "./offer-access";
import { nativeTool, objectOutput, required } from "./native-tool";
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
    description: "For the creating grant only. On a successful fresh read take _meta['com.runeditrun/private-booking-url'] privately. Never log or forward it to another recipient. No dispatch.",
    scope: "dial:offer-handoff", readOnly: true, input: z.object({ id: z.string().regex(/^[0-9A-Z]{26}$/) }).strict(),
    outputSchema: objectOutput, classes: ["sensitive"], clauses: ["AUTH-007", "LINK-002", "AGENT-001"],
    target: args => ({ kind: "booking_link", id: String(args.id) }),
    authorize: async (args, ctx) => { await currentOffer(services, ctx, args); },
    classify: () => [{ class: "sensitive", facts: { measure: 1, kind: "private booking capability" } }],
    async run(args, ctx) {
      const { link, bound, state } = await currentOffer(services, ctx, args);
      if (state !== "active") throw refusal(state === "used" ? "link_used" : state === "expired" ? "link_expired" : "not_found");
      const profile = required(await services.hostProfile.getProfile());
      const { event, host } = await offerEvent(services, ctx, link.eventTypeId, profile.id, bound.revision);
      const starts = JSON.parse(required(link.offeredSlotsJson)) as { startAt: string }[];
      for (const { startAt } of starts) {
        const selection = await services.availability.verifyOperatorSelection(event.id, startAt,
          { overrideNoticeAndHorizon: false }, new Date(ctx.now()), undefined, undefined, undefined, link.id);
        if (selection.kind !== "valid") throw refusal("slot_invalid");
      }
      const token = required(await services.bookingLinks.handoff(principal(ctx), link.id));
      const resolved = await services.bookingLinks.resolve(event.slug, token);
      if (resolved?.kind !== "active" || resolved.event.bookingLink?.id !== link.id) throw refusal("not_found");
      const guard = liveGrant(ctx), restrictions = required(await services.bookingLinks.restrictions(bound));
      required(await ctx.db.prepare(`SELECT 1 FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id
        JOIN event_types e ON e.id=l.event_type_id JOIN host_profiles p ON p.singleton_key='default'
        WHERE l.id=? AND t.token_hash=? AND l.consumed_at IS NULL AND l.revoked_at IS NULL
          AND l.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND e.updated_at=? AND p.updated_at=?
          AND ${offerableEvent} AND ${guard.sql} AND ${restrictions.sql}`)
        .bind(link.id, link.tokenHash, event.updatedAt, host.updatedAt, ...guard.params, ...restrictions.params).first());
      required(capture)(link.id, privateLinkUrl(ctx.origin, host.handle, event.slug, token));
      return { result: { id: link.id, expiresAt: link.expiresAt, dispatch: "none" } };
    },
  });
}
