import { z } from "zod";
import type { JsonSchemaObject, ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { readStops, STOP_CALLS, STOP_SCOPES, type Stop } from "../core/features/public-abuse/company-stops";
import { nativeTool, standard } from "./native-tool";

/** Every tool of a company publishes these two calls in the same words, so the shared schema is the input schema itself. */
const shared = <T>(call: { input: object }) => z.fromJSONSchema(call.input as Parameters<typeof z.fromJSONSchema>[0]) as z.ZodType<T>;
const published = (tool: ToolDefinition, call: { input: object }): ToolDefinition => ({ ...tool, inputSchema: call.input as JsonSchemaObject });

export function stopTools(services: AppServices): ToolDefinition[] {
  const { read, take } = STOP_CALLS;
  return [
    published(nativeTool({
      name: "dial.stops.read", title: read.title, description: read.description, scope: STOP_SCOPES.read, readOnly: true,
      input: shared<{ since?: string }>(read), outputSchema: read.output, classes: ["standard"], clauses: ["PUBLIC-006"],
      classify: () => standard(),
      async run({ since }) { return { result: await services.letterStops.read(since) }; },
    }), read),
    published(nativeTool({
      name: "dial.stops.take", title: take.title, description: take.description, scope: STOP_SCOPES.take, readOnly: false,
      input: shared<{ stops: Stop[]; since?: string }>(take), outputSchema: take.output, classes: ["standard"], clauses: ["PUBLIC-006"],
      classify: () => standard(),
      summary: ({ stops }) => ({ items: [`Send no more letters to ${stops.length} ${stops.length === 1 ? "person" : "people"} who said stop. Mail about their own appointments, requests and payments still goes.`] }),
      async run({ stops: rows, since }, ctx) {
        const { stops, unreadable } = readStops(rows, ctx.now());
        const taken = await services.letterStops.take(stops);
        const heard = since === undefined ? {} : await services.letterStops.read(since, stops.map(stop => stop.email));
        return { result: { ...taken, unreadable, ...heard } };
      },
    }), take),
  ];
}
