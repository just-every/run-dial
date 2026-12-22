import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { AppServices } from "../core/app/services";
import { nativeEvent } from "../core/features/bookings/delegation";
import { offerableEvent, offerRevision, type OfferGuard, type OfferPrincipal } from "../core/features/booking-links/prospect";
import type { ToolContext } from "./native-tool";
import { required } from "./native-tool";
import { refusal } from "./refusals";

export function principal(ctx: ToolContext): OfferPrincipal {
  return { sponsor: ctx.person.id, agent: ctx.agent.id, client: ctx.clientId ?? null,
    consent: required(ctx.consent), specialist: ctx.agent.specialist ?? null };
}

/** The door reserves a signed decision before running a command. Recheck
 * that revision and its authority in the transaction after all busy reads. */
export function liveGrant(ctx: ToolContext): OfferGuard {
  const consent = required(ctx.consent);
  return {
    sql: `EXISTS (SELECT 1 FROM agent_door_state s JOIN agent_door_audit a ON a.id=?
      JOIN agent_door_agents g ON g.id=? AND g.revoked=0 AND g.sponsor=?
      JOIN oa_operators o ON o.id=g.sponsor AND o.status='active' AND o.role='owner'
      JOIN bs_settings b ON b.singleton=1 AND b.stopped=0
      WHERE s.id=1 AND s.local_paused=0 AND a.agent=g.id AND json_extract(a.row,'$.tombstone') IS NULL
        AND json_extract(a.row,'$.consent')=? AND json_extract(a.row,'$.sponsor.id')=o.id
        AND json_extract(a.row,'$.revision')=json_extract(s.envelope,'$.revision')
        AND json_extract(s.envelope,'$.exp')>unixepoch('now') AND json_extract(s.envelope,'$.paused')=0
        AND NOT EXISTS (SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?)
        AND NOT EXISTS (SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=g.id))`,
    params: [ctx.operationId, ctx.agent.id, ctx.person.id, consent, consent],
  };
}

export async function offerEvent(services: AppServices, ctx: ToolContext, id: string, hostId: string, revision?: string) {
  required(await nativeEvent(ctx.db, id));
  const event = required(await services.eventTypes.getEventType(id));
  const host = required(await services.hostProfile.getProfile(event));
  if (hostId !== host.id) throw refusal("not_found");
  if (!await ctx.db.prepare(`SELECT 1 FROM event_types e WHERE e.id=? AND ${offerableEvent}`).bind(id).first())
    throw refusal("event_unavailable");
  const current = await offerRevision(event, host);
  if (revision && current !== revision) throw new ToolRefusal("revision_conflict", "The host or event has changed.", {
    next: "Refresh dial.booking_links.events and dial.availability.slots before making a new offer.",
  });
  return { host, event, revision: current };
}

export async function currentOffer(services: AppServices, ctx: ToolContext, target: { id: string } | { creationKey: string }) {
  const offer = required(await services.bookingLinks.delegated(principal(ctx), target));
  required(await nativeEvent(ctx.db, offer.link.eventTypeId));
  return offer;
}
