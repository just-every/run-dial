import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { nameable } from "../../modules/agent-door/schema-words.ts";
import { refusal } from "./refusals";
import type { ClassAndFacts, JsonSchema, JsonSchemaObject, ToolContext, ToolDefinition } from "../../modules/agent-door/types.ts";
import { checkSchedulingTarget } from "./scheduling-access";
import { requireNativeOwner } from "../core/features/operators/authority";

export type { ClassAndFacts, ToolContext } from "../../modules/agent-door/types.ts";
export const standard = (items = 1): ClassAndFacts[] => [{ class: "standard", facts: { measure: items } }];
export const live = (service: string): ClassAndFacts => ({ class: "live", facts: { measure: 1, service } });
export const external = (recipients: number, counterparty: "internal" | "known" | "new" | "public" = "known"): ClassAndFacts => ({ class: "external", facts: { measure: recipients, counterparty } });

type Definition<T extends z.ZodType> = Omit<ToolDefinition, "inputSchema" | "run" | "classify" | "summary" | "revision" | "authority" | "authorize"> & {
  input: T;
  run(args: z.output<T>, ctx: ToolContext): ReturnType<ToolDefinition["run"]>;
  authorize?(args: z.output<T>, ctx: ToolContext): Promise<void>;
  classify(args: z.output<T>, ctx: ToolContext): ReturnType<ToolDefinition["classify"]>;
  summary?: (args: z.output<T>, ctx: ToolContext) => ReturnType<NonNullable<ToolDefinition["summary"]>>;
  revision?: (args: z.output<T>, ctx: ToolContext) => ReturnType<NonNullable<ToolDefinition["revision"]>>;
  authority?: "none" | ((args: z.output<T>, ctx: ToolContext) => ReturnType<Exclude<ToolDefinition["authority"], string | undefined>>);
};

export function nativeTool<T extends z.ZodType>(definition: Definition<T>): ToolDefinition {
  const { input, run, classify, summary, revision, authority, authorize, ...rest } = definition;
  const parsed = (args: Record<string, unknown>) => {
    const result = input.safeParse(args);
    if (!result.success) {
      // The door has already named whatever the published schema shows. This is a rule it cannot
      // show: name the field and the rule, never the value or a name the caller invented.
      const issues = result.error.issues;
      const issue = issues.find(item => item.path.length) ?? issues[0]!;
      const named = issue.path.length > 0 && issue.path.every(part => typeof part === "number" || nameable(String(part)));
      const field = named ? issue.path.join(".") : undefined;
      const rule = issue.message === "Invalid input" || issue.code === "unrecognized_keys" ? "" : ` ${field ? `${field}: ` : ""}${issue.message}`;
      throw new ToolRefusal("invalid_arguments", `The arguments do not match this Dial tool's input requirements.${rule}`, {
        ...(field ? { field } : {}), next: "Check the tool's inputSchema in tools/list and correct the missing or invalid fields.",
      });
    }
    return result.data;
  };
  const check = async (ctx: ToolContext, args: Record<string, unknown>) => {
    try { await requireNativeOwner(ctx.db, ctx.person.id); }
    catch {
      throw new ToolRefusal("role_forbidden", "Dial could not verify the sponsoring operator as a workspace owner.", {
        next: "Have a workspace owner review the agent's access in Dial.",
      });
    }
    const values = parsed(args);
    await checkSchedulingTarget(ctx.db, definition.name, args);
    await authorize?.(values, ctx);
    return values;
  };
  const inputSchema = z.toJSONSchema(input, { io: "input", unrepresentable: "any" }) as JsonSchemaObject;
  delete inputSchema.$schema;
  return {
    ...rest, inputSchema, untrusted: true,
    async authorize(args, ctx) { await check(ctx, args); },
    async classify(args, ctx, completed) {
      const input = await check(ctx, args);
      return completed ? [...completed] : classify(input, ctx);
    },
    async run(args, ctx) { return run(await check(ctx, args), ctx); },
    ...(summary ? { summary: async (args: Record<string, unknown>, ctx: ToolContext) => { return summary(await check(ctx, args), ctx); } } : {}),
    ...(revision ? { revision: async (args: Record<string, unknown>, ctx: ToolContext) => { return revision(await check(ctx, args), ctx); } } : {}),
    ...(authority === "none" ? { authority } : authority ? { authority: async (args: Record<string, unknown>, ctx: ToolContext) => { return authority(await check(ctx, args), ctx); } } : {}),
  };
}

export function required<T>(record: T | undefined | null): T {
  if (record === undefined || record === null) throw refusal("not_found");
  return record;
}

export const objectOutput: JsonSchema = { type: "object" };
export const arrayOutput: JsonSchema = { type: "array", items: { type: "object" } };
