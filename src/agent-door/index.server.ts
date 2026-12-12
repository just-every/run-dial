import { createAgentDoor,type AgentDoorOptions } from "../../modules/agent-door/index.ts";
import type { AppBindings } from "../core/app/bindings";
import type { AppServices } from "../core/app/services";
import type { RuntimeEnvironment } from "../core/shared/runtime-env";
import { dialBusinessSettings,dialOwnerTrust } from "./business";
import { dialPeople } from "./people";
import { dialTools } from "./tools";
import { dialResources } from "./resources";
import { templateMatches } from "../../modules/agent-door/registry.ts";
import { registryMetadata } from "./registry-metadata";
import { agentDocumentation } from "./documentation";

export const capabilities = ["tools", "policy", "pause", "audit", "idempotency", "events"] as const;
export const specialist = "scheduling coordinator";
export const notTools: NonNullable<AgentDoorOptions["notTools"]> = [
  { clauses: ["CAL-001", "CAL-010", "PAY-001", "PAY-006", "FLOW-005"], reason: "connector" },
  { clauses: ["DATA-003", "MIGRATE-001"], reason: "import-door" },
  { clauses: ["OPER-001", "OPER-002"], reason: "installation" },
  { clauses: ["PROFILE-002", "BRAND-001", "BOOK-011", "AGENT-005", "LINK-001", "LINK-002", "POLL-001"], reason: "screen" },
];

/** One installation door. There is no SDK/device/session credential conversion. */
export function dialAgentDoor(env: AppBindings, runtime: RuntimeEnvironment, services: AppServices) {
  const trust = dialOwnerTrust(runtime);
  const business = dialBusinessSettings({ db: env.DB, trust });
  const eventReaders = dialResources(services);
  const people = dialPeople({ db: env.DB, session: request => services.operators.auth.getSession(request) });
  const options = {
    seed: "dial", name: "Dial", specialist, db: env.DB, origin: new URL(runtime.APP_URL).origin,
    trust, capabilities, tools: dialTools(services), resources: [], notTools,
    async eventVisible(event, principal) {
      const reader = eventReaders.find(resource => templateMatches(resource.uriTemplate, event.uri));
      if (!reader || reader.scope && !principal.scopes.includes(reader.scope)) return false;
      return Boolean(await reader.read(event.uri, { ...principal, db: env.DB }));
    },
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
      messages: () => [{ role: "user", content: { type: "text", text: "Act as a scheduling coordinator for the sponsoring native owner. Inspect current records, use server-computed classes, preserve native revisions, and obtain named approvals when required. Queued work, mail edges, team administration, subscriptions and resource refresh are undeclared. Never invent a grant, send, charge or delayed effect. MCP supports 2026-07-28 and 2025-11-25." } }],
    }],
  } satisfies AgentDoorOptions & { capabilities: typeof capabilities };
  const door = createAgentDoor(options);
  return { door, async handle(request: Request) {
    if (new URL(request.url).pathname === "/docs/agents") return agentDocumentation(request, registryMetadata(options));
    return await business.handle(request) ?? await door.handle(request);
  } };
}
