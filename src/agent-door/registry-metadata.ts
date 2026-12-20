import type { AgentDoorOptions, ResourceDefinition, Runtime } from "../../modules/agent-door/types.ts";
import { offers } from "../../modules/agent-door/capabilities.mjs";
import { describeTool, registry } from "../../modules/agent-door/registry.ts";
import { eventsTool } from "../../modules/agent-door/events.ts";

// The native readers gate individual results, never admission to events.list.
// Only describe the extra checks, without publishing private reader templates.
function eventVisibility(readers: ResourceDefinition[]) {
  const scopes = readers.flatMap(reader => reader.scope ? [reader.scope] : []);
  return {
    nativeRecordScopes: [...new Set(scopes)].sort(),
    nativeOwner: true,
    clients: { history: true, sensitive: "autonomous", dailyCap: false },
    polls: { currentHost: true, sensitive: "autonomous", measure: "participantCount", applicableDailyCap: false },
  };
}

/** Describe registration definitions without resolving, classifying or running a tool. */
export function registryMetadata(options: AgentDoorOptions, eventReaders: ResourceDefinition[]) {
  const runtime: Runtime = { options, tools: registry(options), now: options.now ?? Date.now };
  const events = offers(options.capabilities, "events") ? eventsTool(runtime) : undefined;
  const tools = events ? [...runtime.tools, events] : runtime.tools;
  const resources = offers(options.capabilities, "resources") ? options.resources ?? [] : [];
  return {
    seed: options.seed,
    resource: `${options.origin}/mcp`,
    name: options.name,
    specialist: options.specialist,
    tools: tools.filter(tool => tool.exposure !== "invoke")
      .sort((a, b) => a.name.localeCompare(b.name)).map(definition => {
        const tool = describeTool(definition);
        return {
          name: tool.name, title: tool.title, description: tool.description,
          classes: tool._meta["com.runeditrun/classes"], scope: tool._meta["com.runeditrun/scope"],
          annotations: { readOnlyHint: tool.annotations.readOnlyHint },
          requirements: {
            idempotencyKey: tool.inputSchema.required?.includes("idempotency_key") ?? false,
            ...(definition.proof ? { nativeProofKind: definition.proofKind } : {}),
            ...(definition === events ? { eventVisibility: eventVisibility(eventReaders) } : {}),
          },
        };
      }),
    resourceTemplates: [...resources]
      .sort((a, b) => a.uriTemplate.localeCompare(b.uriTemplate))
      .map(resource => ({ name: resource.name, uriTemplate: resource.uriTemplate, description: resource.description ?? "" })),
  };
}

export type RegistryMetadata = ReturnType<typeof registryMetadata>;
