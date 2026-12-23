import { offerResponse } from "./offer-handoff";
import { createAgentDoor,type AgentDoorOptions } from "../../modules/agent-door/index.ts";
import type { AppBindings } from "../core/app/bindings";
import type { AppServices } from "../core/app/services";
import type { RuntimeEnvironment } from "../core/shared/runtime-env";
import { mailApprovers } from "./approval-mail";
import { dialBusinessSettings,dialOwnerTrust } from "./business";
import { dialPeople } from "./people";
import { dialTools } from "./tools";
import { dialResources } from "./resources";
import { answered } from "../../modules/agent-door/policy/document.ts";
import { policyState, setupUrl } from "../../modules/agent-door/policy-store.ts";
import { templateMatches } from "../../modules/agent-door/registry.ts";
import { registryMetadata } from "./registry-metadata";
import { agentDocumentation } from "./documentation";
import { deploymentHealth } from "../base/deployment-health";
import { relayStops, STOP_ROUND } from "../core/features/public-abuse/company-stops";

export const capabilities = ["tools", "policy", "pause", "audit", "idempotency", "events"] as const;
export const specialist = "scheduling coordinator";
export const notTools: NonNullable<AgentDoorOptions["notTools"]> = [
  { clauses: ["CAL-001", "CAL-010", "PAY-001", "PAY-006", "FLOW-005"], reason: "connector" },
  { clauses: ["MIGRATE-001"], reason: "import-door" },
  { clauses: ["OPER-001", "OPER-002"], reason: "installation" },
  { clauses: ["PROFILE-002", "BRAND-001", "AGENT-005", "LINK-001", "POLL-001"], reason: "screen" },
];

/** One installation door. There is no SDK/device/session credential conversion. */
export function dialAgentDoor(env: AppBindings, runtime: RuntimeEnvironment, services: AppServices) {
  const trust = dialOwnerTrust(runtime);
  const business = dialBusinessSettings({ db: env.DB, trust });
  const people = dialPeople({ db: env.DB, session: request => services.operators.auth.getSession(request) });
  const handoff = offerResponse();
  let mailQueued = false;
  const tools = (decideAt?: string) => dialTools(services, handoff.capture, { queued: () => { mailQueued = true; }, decideAt });
  const instructions = "Use /docs/agents and the sponsoring native owner's current company policy. Establish hours and publish, then check dial.availability.slots. For a business with several people, add each with dial.people.add, then pass person to say whose hours, events, bookings or report you mean; a call that leaves it out is refused with the list. Before promising a date, or answering about an accepted order, read dial.availability.capacity for those dates and quote its computedAt and time zone. Never promise a date it reports as unknown. For a named prospect use dial.booking_links.events, dial.availability.slots, dial.booking_links.offer_times (1–12 actual starts, dial:offer-times) or dial.booking_links.offer (exactly three, dial:offer), then dial.booking_links.handoff privately. Check dial.booking_links.outcome or withdraw with dial.booking_links.revoke. Never log the URL or identity. Only book agreed visitor choices. Dial emails the invitee when you book, move or cancel: read notices in the answer and do not send a second message. Tell them yourself only when notices says to. The first booking, move or cancellation that emails a client waits for the owner's yes unless company policy names customer mail: that yes carries it out at once, so ask the owner for nothing more. Repeat the same call with the same idempotency_key to read the answer, and hold no other time for the client meanwhile. To bill visits elsewhere, mark who came, then read dial.bookings.to_bill. Use a fresh idempotency_key per change, the current occurrenceId for moves, cancellations and attendance, and dial.bookings.outcomes to recheck exact links and results. To keep a CRM or other system in step, first ask whether the owner connected it in Dial's Settings: then Dial tells it about each booking itself. If not, read dial.bookings.changes from your saved cursor and record the deal with dial.bookings.link_opportunity. Use dial.clients.stop only for a person who wants no contact at all: it also ends mail about their own appointments and refuses their bookings. For letters alone, use dial.stops.take. Never infer consent or attendance. To move a host in from another scheduler, use dial.move_in.preview, prepare, apply and status, and follow the switch-over order status returns before publishing. Dial never writes to anyone about a moved-in booking when you move in or follow the old scheduler. Each action needs its own scope. Follow named review when requested. When a call answers approval_required, Dial mails its link to those who can approve it, so do not write to them about it: requests made within two minutes share one mail. A mail is not an answer. No other sends, charges, approval bypass, account creation or provider sign-ins. " + STOP_ROUND("dial", Boolean(relayStops(runtime)));
  const options: AgentDoorOptions = {
    instructions,
    seed: "dial", name: "Dial", specialist, db: env.DB, origin: new URL(runtime.APP_URL).origin,
    trust, capabilities, tools: tools(), resources: [], notTools,
    async currentScopes(principal) {
      const owner = await people.person(principal.person.id);
      if (!owner?.active || principal.source === "business" && await people.businessStopped?.()) return [];
      return principal.scopes;
    },
    async eventVisible(event, principal) {
      const reader = eventReaders.find(resource => templateMatches(resource.uriTemplate, event.uri));
      if (!reader || reader.scope && !principal.scopes.includes(reader.scope)) return false;
      return Boolean(await reader.read(event.uri, { ...principal, db: env.DB }));
    },
    onEvent: event => mailApprovers(native, people, event),
    people,
    installer: {
      keys: runtime.RER_AGENT_INSTALLER_KEYS ? JSON.parse(runtime.RER_AGENT_INSTALLER_KEYS) as Record<string, JsonWebKey> : null,
      async sponsor() {
        const owner = await env.DB.prepare("SELECT operator_id FROM operator_setup_identity WHERE singleton_key='default'").first<string>("operator_id");
        return owner ? people.person(owner) : null;
      },
      jobs: [{ id: "scheduling-read", title: "Read scheduling configuration", scopes: ["dial:read"] }],
    },
    prompts: [{ name: "coordinate", title: "Coordinate scheduling", description: "Use Dial's current native scheduling tools under the sponsor's policy.", clauses: ["AGENT-001"],
      messages: () => [{ role: "user", content: { type: "text", text: instructions } }],
    }],
  };
  const native = { options, tools: options.tools, now: Date.now };
  const eventReaders = dialResources(services, native);
  const door = createAgentDoor(options);
  /** A policy adopted before agents' bookings sent mail may not answer the external class. Booking then goes on without mail. */
  const currentDoor = async () => {
    const state = await policyState(native);
    return !state.document || answered(state.document, "external") ? door : createAgentDoor({ ...options, tools: tools(setupUrl(native, state)) });
  };
  return { door, async handle(request: Request, context?: Pick<ExecutionContext, "waitUntil">) {
    if (new URL(request.url).pathname === "/docs/agents") {
      return agentDocumentation(request, registryMetadata(options, eventReaders), deploymentHealth(env).deployment);
    }
    const response = await business.handle(request) ?? await handoff.finish(request, await (await currentDoor()).handle(request));
    // The mail is committed. Hand it over now, as a host's own change does, instead of at the next scheduled pass.
    if (mailQueued) context?.waitUntil(services.delivery.enqueueDue(env.JOBS));
    return response;
  } };
}
