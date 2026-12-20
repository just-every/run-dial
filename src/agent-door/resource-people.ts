import type { Runtime } from "../../modules/agent-door/types.ts";
import { policyRefusal, policyState } from "../../modules/agent-door/policy-store.ts";
import { decide } from "../../modules/agent-door/policy/decide.ts";
import type { AppServices } from "../core/app/services";
import { nativeResource,recordCount,resourceText } from "./resource-definition";

export function peopleResources(services: AppServices, runtime: Runtime) {
  return [nativeResource("clients", "Client record", async (id, ctx) => {
    // History-only email groupings have no native identity; never manufacture one.
    const profile = await ctx.db.prepare("SELECT id, email, revision, created_at AS createdAt, updated_at AS updatedAt FROM client_profiles WHERE id=?")
      .bind(id).first<{ id: string; email: string; revision: number; createdAt: string; updatedAt: string }>();
    if (!profile) return null;
    const history = await services.clients.history(profile.email, 100, 0, true);
    if (!history.totalCount) return null;
    // A standard event scan cannot approve, review or reserve daily sensitive
    // usage. In those cases require the separately audited client history tool.
    const state = await policyState(runtime);
    if (policyRefusal(runtime, state, ["sensitive"]) || !state.document) return null;
    if (state.document.rules.some(rule => (rule.class === "sensitive" || rule.class === "*") && rule.max_per_day !== undefined)) return null;
    const decision = decide({ document: state.document, revision: state.revision, usageToday: () => 0,
      call: { seed: runtime.options.seed, specialist: ctx.agent.specialist ?? null, agent: ctx.agent.id,
        classes: [{ class: "sensitive", facts: { measure: history.ids.length + 1, kind: "client scheduling records" } }] } });
    if (decision.result !== "autonomous") return null;
    const details = await services.clients.records.details(profile.email);
    return {
      ...profile, aliases: details.aliases,
      notes: details.notes.map(note => ({ ...note, body: resourceText(note.body) })),
      fields: details.fields.map(field => ({ id: field.id, label: resourceText(field.label), value: resourceText(field.value) })),
    };
  }, record => ({ kind: recordCount(record.notes) || recordCount(record.fields) ? "client-with-private-notes-or-fields" : "client-identity" }))];
}
