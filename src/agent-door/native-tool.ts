import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { nameable } from "../../modules/agent-door/schema-words.ts";
import { refusal } from "./refusals";
import type { ClassAndFacts, JsonSchema, JsonSchemaObject, ToolContext, ToolDefinition } from "../../modules/agent-door/types.ts";
import { checkSchedulingTarget } from "./scheduling-access";
import { resolvePerson, type Whose } from "./whose";
import { requireNativeOwner } from "../core/features/operators/authority";
import { without } from "../core/shared/without";

export type { ClassAndFacts, ToolContext } from "../../modules/agent-door/types.ts";
export const standard = (items = 1): ClassAndFacts[] => [{ class: "standard", facts: { measure: items } }];
export const live = (service: string): ClassAndFacts => ({ class: "live", facts: { measure: 1, service } });
export const external = (recipients: number, counterparty: "internal" | "known" | "new" | "public" = "known"): ClassAndFacts => ({ class: "external", facts: { measure: recipients, counterparty } });

/** A tool with a `person` argument finds here whose calendar the call is for. */
type NativeContext = ToolContext & Whose;
/** `judgedOn` is what the tool's `judges` answered when this very call was judged. */
type RunContext = NativeContext & { judgedOn: string | null };

type Definition<T extends z.ZodType> = Omit<ToolDefinition, "inputSchema" | "run" | "classify" | "summary" | "revision" | "authority" | "authorize" | "standing"> & {
  input: T;
  /** False when the arguments already say whose it is, as an event or booking id does. */
  needsPerson?(args: z.output<T>): boolean;
  /** A change that may name someone already removed. Reads always may. */
  removedToo?: true;
  run(args: z.output<T>, ctx: RunContext): ReturnType<ToolDefinition["run"]>;
  /** The revision of what `classify` compares the call with. The write must hold only while it is still this one: between
   * the judgement and the write another call can change it, and then nobody has judged what this one does. */
  judges?(args: z.output<T>, ctx: NativeContext): Promise<string | null>;
  authorize?(args: z.output<T>, ctx: NativeContext): Promise<void>;
  classify(args: z.output<T>, ctx: NativeContext): ReturnType<ToolDefinition["classify"]>;
  summary?: (args: z.output<T>, ctx: NativeContext) => ReturnType<NonNullable<ToolDefinition["summary"]>>;
  revision?: (args: z.output<T>, ctx: NativeContext) => ReturnType<NonNullable<ToolDefinition["revision"]>>;
  authority?: "none" | ((args: z.output<T>, ctx: NativeContext) => ReturnType<Exclude<ToolDefinition["authority"], string | undefined>>);
  /** Kinds of mail to clients that wait for the owner's first yes, each with the sentence on what a lasting yes allows. */
  standing?: { words: Record<string, string>; kind(args: z.output<T>, ctx: NativeContext): Promise<string | null> };
};

export function nativeTool<T extends z.ZodType>(definition: Definition<T>): ToolDefinition {
  const { input, needsPerson, removedToo, run, judges, classify, summary, revision, authority, authorize, standing, ...rest } = definition;
  const takesWhy = !definition.readOnly && definition.widens === undefined && authority !== "none";
  const parsed = (args: Record<string, unknown>) => {
    const result = input.safeParse(takesWhy ? without(args, "why") : args);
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
    const whose = takesPerson && (needsPerson?.(values) ?? true) ? await resolvePerson(ctx, args.person, definition.readOnly || removedToo === true) : { whose: null };
    const native: NativeContext = { ...ctx, ...whose };
    await authorize?.(values, native);
    return [values, native] as const;
  };
  const inputSchema = z.toJSONSchema(input, { io: "input", unrepresentable: "any" }) as JsonSchemaObject;
  delete inputSchema.$schema;
  const takesPerson = "person" in (inputSchema.properties ?? {});
  // The owner decides on what the request shows, so a change can carry its reason there. Two kinds of tool publish a
  // closed schema that Base checks field by field: those that only revoke, and those that only record.
  if (takesWhy) inputSchema.properties = { ...inputSchema.properties, why: { type: "string", maxLength: 500, description: "Your reason, shown to the owner if this needs approval." } };
  // The door judges and runs one call with the same arguments object, so what was judged stays with it.
  const judged = new WeakMap<Record<string, unknown>, string | null>();
  return {
    ...rest, inputSchema, untrusted: true,
    async authorize(args, ctx) { await check(ctx, args); },
    async classify(args, ctx, completed) {
      const checked = await check(ctx, args);
      if (completed) return [...completed];
      // Read before the judgement, so a change during it counts as one after it.
      if (judges) judged.set(args, await judges(...checked));
      return classify(...checked);
    },
    async run(args, ctx) {
      const [values, native] = await check(ctx, args), judgedOn = judged.get(args);
      if (judges && judgedOn === undefined) throw new Error(`${definition.name} ran without being judged.`);
      return run(values, { ...native, judgedOn: judgedOn ?? null });
    },
    ...(summary ? { summary: async (args: Record<string, unknown>, ctx: ToolContext) => {
      const shown = await summary(...await check(ctx, args)), why = takesWhy && typeof args.why === "string" ? args.why.trim() : "";
      return why ? { ...shown, items: [...shown.items ?? [], `Reason given: ${why}`] } : shown;
    } } : {}),
    ...(standing ? { standing: { words: standing.words, kind: async (args: Record<string, unknown>, ctx: ToolContext) => standing.kind(...await check(ctx, args)) } } : {}),
    ...(revision ? { revision: async (args: Record<string, unknown>, ctx: ToolContext) => revision(...await check(ctx, args)) } : {}),
    ...(authority === "none" ? { authority } : authority ? { authority: async (args: Record<string, unknown>, ctx: ToolContext) => authority(...await check(ctx, args)) } : {}),
  };
}

export function required<T>(record: T | undefined | null): T {
  if (record === undefined || record === null) throw refusal("not_found");
  return record;
}

export const objectOutput: JsonSchema = { type: "object" };
export const arrayOutput: JsonSchema = { type: "array", items: { type: "object" } };
