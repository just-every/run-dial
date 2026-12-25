import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { eventBookingPolicySchema } from "../core/shared/booking-policy";
import { correspondenceConfigSchema,correspondenceTemplateKeys,defaultCorrespondenceTemplates,requestRoutingSchema,templateWords,type CorrespondenceTemplateKey } from "../core/shared/correspondence";
import { missingEvent } from "./refusals";
import { nowIso } from "../core/shared/ids";
import { eventChangeClasses,eventIdInput,eventWrite } from "./event-tool-support";
import { correspondenceWords } from "./event-words";
import { nativeTool,objectOutput,required,standard } from "./native-tool";

// Native templates need current question metadata. The repository parses that after this route-shaped envelope.
const correspondenceInput = z.object({
  inviteeConfirmationEnabled: z.boolean().default(true),
  invitationManageLinkEnabled: z.boolean().default(true),
  requestRouting: requestRoutingSchema.optional(),
  templates: correspondenceConfigSchema().shape.templates,
}).strict();

const inBraces = (key: CorrespondenceTemplateKey, questions?: Parameters<typeof templateWords>[1]) => templateWords(key, questions).map(word => `{${word}}`);
/** The published list, grouped by templates that take the same words. */
const wordsByTemplate = [...new Set(correspondenceTemplateKeys.map(key => inBraces(key).join(", ")))]
  .map(words => `${correspondenceTemplateKeys.filter(key => inBraces(key).join(", ") === words).join(", ")} take ${words}.`).join(" ");
const isTemplate = (key: unknown): key is CorrespondenceTemplateKey => (correspondenceTemplateKeys as readonly unknown[]).includes(key);

/** The correspondence as it can be saved, or the refusal. Checked before anybody is asked for a yes to it, and again as it is saved. */
async function savable(services: AppServices, id: string, correspondence: z.output<typeof correspondenceInput>) {
  required(await services.correspondence.read(id));
  const parsed = await services.correspondence.parse(id, correspondence);
  if (!parsed.success) {
    const { issues } = parsed.error, wrong = [...new Set(issues.map(issue => issue.path[1]).filter(isTemplate))];
    const questions = wrong.length ? await services.correspondence.questions(id) : [];
    throw new ToolRefusal("invalid_template", "The event correspondence contains an invalid template. Nothing was saved.", {
      fields: [...new Set(issues.map(issue => issue.path.join(".")))],
      problems: issues.slice(0, 40).map(issue => ({ field: issue.path.join("."), problem: issue.message.slice(0, 200) })),
      allowedWords: Object.fromEntries(wrong.map(key => [key, inBraces(key, questions)])),
      next: "Correct each field in problems. Use only the words that allowedWords lists for that template, in braces and spelled exactly so, or write plain text. Then save the whole correspondence again.",
    });
  }
  if (parsed.data.requestRouting && (await services.correspondence.unknownOperators(parsed.data.requestRouting.operatorIds)).length) throw new ToolRefusal("request_recipient_unknown", "A request email recipient lacks access to Dial.", {
    next: "Check requestRouting.operatorIds with the workspace owner and select current operators.",
  });
  return parsed.data;
}

export function eventConfigurationTools(services: AppServices): ToolDefinition[] {
  const read = { scope: "dial:read", readOnly: true, input: eventIdInput, outputSchema: objectOutput, classes: ["standard"] as ["standard"], classify: () => standard() };
  const policyClauses = ["AVAIL-012", "BOOK-015"];
  return [
    nativeTool({
      ...read, name: "dial.event.get_policy", title: "Read event booking policy", description: "Read native locked timezone, invitee change cutoffs and reschedule cap.",
      clauses: policyClauses, run: async args => ({ result: required(await services.bookingPolicies.read(args.id)) }),
    }),
    eventWrite(services, {
      name: "dial.event.save_policy", title: "Save event booking policy", description: "Save native booking policy, preserving the paid-event rule that the cancellation cutoff cannot start inside the free cancellation window.",
      input: eventIdInput.extend({ policy: eventBookingPolicySchema }).strict(), clauses: [...policyClauses, "PAY-003"],
      items: args => [`Booking policy: ${JSON.stringify(args.policy)}`],
      run: async args => {
        if (await services.payments.cutoffConflicts(args.id, args.policy.cancellationCutoffMinutes)) throw new ToolRefusal("window_inside_cutoff", "The cancellation cutoff starts inside the free cancellation window.", {
          next: "Read dial.payments.terms_get and keep cancellationCutoffMinutes at or below the free window in minutes.",
        });
        return { result: required(await services.bookingPolicies.save(args.id, args.policy, nowIso())) };
      },
    }),
    nativeTool({
      ...read, name: "dial.event.get_correspondence", title: "Read event correspondence", description: "Read native invitee confirmation, invitation management link, request routing and editable message templates.",
      clauses: ["NOTIFY-009", "REQUEST-004"], run: async args => ({ result: required(await services.correspondence.read(args.id)) }),
    }),
    eventWrite(services, {
      name: "dial.event.save_correspondence", title: "Save event correspondence", description: "Save native correspondence after current-question and privacy validation. Request routing accepts only existing operators with access. A template may use only these words, in braces and spelled exactly like this. " + wordsByTemplate + " Each also takes {answer.KEY} for a current question key from dial.event.get, except that calendar templates take no private answer. A title or subject is one line. null keeps Dial's own text. What is saved goes into the next mail of visits already booked too. A body is the whole mail, and Dial adds the manage link, when it is left out, and Add to calendar. When money was paid, Dial also adds under your words what was paid, the balance and the refund rule to a confirmation, what was paid to a reschedule, and what was paid and refunded to a cancellation: do not write sums or the refund rule yourself. The receipt is a mail of its own. Dial's own body to start from: " + JSON.stringify(defaultCorrespondenceTemplates().confirmationBody) + ".",
      input: eventIdInput.extend({ correspondence: correspondenceInput }).strict(), clauses: ["NOTIFY-009", "NOTIFY-008", "REQUEST-004", "CAL-003"],
      items: args => correspondenceWords(args.correspondence),
      changeClasses: async (args, events) => {
        await savable(services, args.id, args.correspondence);
        return eventChangeClasses(events);
      },
      run: async args => {
        const correspondence = await savable(services, args.id, args.correspondence);
        if (!await services.correspondence.save(args.id, correspondence, nowIso())) throw missingEvent();
        return { result: correspondence };
      },
    }),
    nativeTool({
      ...read, name: "dial.event.get_approval", title: "Read event approval settings", description: "Read whether native bookings need host approval and the approval window.",
      clauses: ["EVENT-008"], run: async args => ({ result: required(await services.bookings.approvalSettings(args.id)) }),
    }),
    eventWrite(services, {
      name: "dial.event.save_approval", title: "Save event approval settings", description: "Require or maintain native host approval. Only a person may turn it off. The native service rejects an approval window longer than seven days.",
      input: eventIdInput.extend({ approval: z.object({ required: z.boolean(), windowHours: z.number().int().min(1).default(24) }).strict() }).strict(), clauses: ["EVENT-008"],
      items: args => [`Host approval: ${args.approval.required ? "required" : "not required"}`, `Approval window: ${args.approval.windowHours} hours`],
      run: async args => {
        const result = await services.bookings.saveApprovalSettings(args.id, args.approval, true);
        if (result.kind === "not_found") throw missingEvent();
        if (result.kind === "approval_window_too_long") throw new ToolRefusal(result.kind, "The approval window exceeds seven days.", {
          next: "Set approval.windowHours to an integer from 1 to 168.",
        });
        if (result.kind === "host_approval_required") throw new ToolRefusal(result.kind, "Only a person can turn off host approval.", {
          next: "Keep approval.required true or have the host review the setting in Dial.",
        });
        return { result: result.settings };
      },
    }),
    nativeTool({
      ...read, name: "dial.event.get_guests", title: "Read event guest settings", description: "Read the native invitee guest limit.",
      clauses: ["EVENT-009"], run: async args => ({ result: required(await services.bookings.guestSettings(args.id)) }),
    }),
    eventWrite(services, {
      name: "dial.event.save_guests", title: "Save event guest settings", description: "Set the native limit of zero to twenty invitee guests for new bookings.",
      input: eventIdInput.extend({ guestLimit: z.number().int().min(0).max(20) }).strict(), clauses: ["EVENT-009"],
      items: args => [`Guest limit for new bookings: ${args.guestLimit}`],
      run: async args => {
        if (!await services.bookings.saveGuestSettings(args.id, args.guestLimit)) throw missingEvent();
        return { result: { guestLimit: args.guestLimit } };
      },
    }),
  ];
}
