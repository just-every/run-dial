import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolContext, ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { moveInChoices, moveInLocation } from "../core/features/move-in";
import { hostDateSchema } from "../core/shared/scheduling";
import { clientWithout } from "./booking-native-state";
import { live, nativeTool, objectOutput, required, standard } from "./native-tool";
import { localTime } from "./reply-facts";
import { resourceText } from "./resource-definition";
import { personInput, type Whose } from "./whose";

const scope = "dial:move-in", clauses = ["DATA-003", "AGENT-001"];
const review = z.object({
  files: z.array(z.object({ name: z.string().max(200), text: z.string().max(524_288) }).strict()).min(1).max(601),
  choices: moveInChoices.omit({ locations: true, person: true, people: true }).extend({ locations: z.array(moveInLocation.extend({ sourceId: z.string().max(2000) }).strict()).max(100).optional(),
    people: z.array(z.object({ sourceId: z.string().max(2000), person: z.string().trim().min(1).max(80) }).strict()).max(100).optional()
      .describe("For a saved calendar shared by several people: whose each old event type is, by its sourceId and an id or handle from dial.people.list. Its bookings go with it. Types not listed go to person.") }).strict().default({}),
  person: personInput,
}).strict();
const comparison = review.partial({ files: true }).extend({ fromDate: hostDateSchema.optional(), throughDate: hostDateSchema.optional() }).strict();
const chosen = ({ choices: { locations, people, ...choices } }: Pick<z.output<typeof review>, "choices">, { whose }: Whose) => ({ ...choices,
  // Everything goes to the first person unless somebody else is named: their hours, zone and clashes are what the plan is checked against.
  ...(whose ? { person: whose.id } : {}), ...(people ? { people: Object.fromEntries(people.map(({ sourceId, person }) => [sourceId, person])) } : {}),
  ...(locations ? { locations: Object.fromEntries(locations.map(({ sourceId, ...place }) => [sourceId, place])) } : {}) });
const into = ({ named }: Whose) => named ? { person: named } : {};
const saved = z.object({ jobId: z.string().min(1).max(100), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const sensitive = (measure = 1) => ({ class: "sensitive" as const, facts: { measure, kind: "booking and customer records" } });
/** Batches one apply call writes. A calendar of 27 records then takes two calls of about 430 of D1's 1,000 queries a request. */
const batches = 8;
/** An undo checks every record that is still in for each batch: with two, 60 bookings take about 360 of those queries a call and 400 about 890. */
const undoBatches = (records: number) => records > 300 ? 1 : 2;
const upload = (args: Pick<z.output<typeof review>, "files">) => args.files.map(file => ({ name: file.name, bytes: new TextEncoder().encode(file.text) }));
/** A time as the person who is asked for a yes reads it on their own wall. */
const hereTime = (instant: string, timezone: string) => `${localTime(instant, timezone)} (${timezone})`;
/** The visits that stay behind, by service and time: whoever is asked must know which ones before saying yes. The clients
 * stand in the preview and the status, not in a request that is kept. */
const leftOut = (visits: Array<{ title: string; startAt: string | null }>, timezone: string) => [
  visits.length === 1 ? "1 future booking is not held by Dial" : `${visits.length} future bookings are not held by Dial${visits.length > 10 ? ". The first ten:" : ""}`,
  ...visits.slice(0, 10).map(({ title, startAt }) => `Not held: ${resourceText(title)}${startAt ? `, ${hereTime(startAt, timezone)}` : ""}`)];
const agent = (ctx: ToolContext) => ({ id: ctx.person.id, agent: true as const });

export function moveInTools(services: AppServices): ToolDefinition[] {
  const { moveIn, switchOver, bookings, hostSetup } = services;
  // The import's own words say what is wrong with a file, a choice or a stale review.
  const answered = async <T>(work: Promise<T>, next: string) => {
    try { return await work; }
    catch (error) {
      if (error instanceof ToolRefusal) throw error;
      const message = error instanceof Error && /^[A-Z][a-z]/.test(error.message) && error.message.length < 350 ? resourceText(error.message) : "Dial refused this import step.";
      throw new ToolRefusal("move_in_refused", message, { next });
    }
  };
  const recheck = "Check dial.move_in.status, then the files and choices, and preview again. Nothing in the schedule changed.";
  const job = (args: z.output<typeof saved>, ctx: ToolContext) => answered((async () => {
    const current = await moveIn.agentRead(args.jobId, agent(ctx));
    if (current.fingerprint !== args.fingerprint) throw new Error("This saved review is not the one named by the fingerprint.");
    return current;
  })(), "Take jobId and fingerprint together from dial.move_in.prepare or dial.move_in.status.");
  const progress = ({ job: { id, state, checkpoint, total } }: Awaited<ReturnType<typeof job>>) => ({ jobId: id, state, done: checkpoint, total });
  const open = async (bookingId: string) => {
    const difference = await moveIn.openDifference(bookingId);
    if (!difference) throw new ToolRefusal("difference_not_open", "The latest catch-up lists no open difference for this booking.", {
      next: "Read the open differences with dial.move_in.status.",
    });
    return difference;
  };

  return [
    nativeTool({
      name: "dial.move_in.preview", title: "Look at a saved schedule before moving it in", scope, readOnly: true,
      description: "Read one person's saved scheduling files and say what would arrive, without writing anything. Pass every file as {name, text}: for Calendly manifest.json with all response files, else the CSV and calendar templates (docs: Moving in). With several people, person says whose calendar the files fill; people who each had an account of their own move in one after the other. If one calendar was shared, choices.people gives single event types and their bookings to somebody else; ask who does which when the files do not say. fills then counts what each person gets. Add everyone first with dial.people.add. Read notHeld (future bookings Dial would not hold: keep those times free), arrivingChanged, eventTypes (what each old link becomes, and settings to redo) and notInTheFiles. A newer capture of the same account previews as a catch-up with differences. One with payment needs no decision: apply writes payment.source on the booking as paid before the move, also when the old scheduler no longer shows it as paid. Up to 1 MiB in one call; larger captures go through Settings, Move in.",
      input: review, outputSchema: objectOutput, classes: ["sensitive"], clauses, classify: () => [sensitive()],
      run: async (args, ctx) => ({ result: { ...into(ctx), ...await answered(moveIn.agentPreview(upload(args), chosen(args, ctx),new Date(ctx.now()).toISOString(), agent(ctx)), recheck) } }),
    }),
    nativeTool({
      name: "dial.move_in.compare", title: "See what Dial would have done with the old scheduler's past bookings", scope, readOnly: true,
      description: "Answers \"What would have happened last month if we had already switched?\" Runs the old scheduler's own past bookings (Calendly, Cal.com, SavvyCal or the templates) through Dial's rules: which it would have offered at the same time, which it would have refused and why, where visits met, and times it would have left open while the business was taken. Uses the saved moves; pass files, as for dial.move_in.preview, to compare records not saved here. With several people, person says whose bookings to compare: ask once for each. Without dates it looks at the last full calendar month in the host's zone; at most 92 days. Tell the owner the headline, the worst examples, where the old service did better and what not_compared leaves open: null means unknown, never fine. The owner sees every case at url. Changes nothing and reaches nobody.",
      input: comparison, outputSchema: objectOutput, classes: ["sensitive"], clauses, classify: () => [sensitive()],
      async run(args, ctx) {
        const given = args.files ? { files: upload({ files: args.files }), choices: chosen(args, ctx) } : undefined;
        const { answer } = await answered(moveIn.compare({ fromDate: args.fromDate, throughDate: args.throughDate, person: ctx.whose?.id }, new Date(ctx.now()), agent(ctx), given),
          "Check the dates and files, and compare again. Nothing was saved or changed.");
        const { examples, ...rest } = answer;
        return { result: { ...rest, examples: examples.map(item => ({ ...item, title: resourceText(item.title), old: resourceText(item.old), ...(item.note ? { note: resourceText(item.note) } : {}) })) } };
      },
    }),
    nativeTool({
      name: "dial.move_in.prepare", title: "Save a move for approval", scope, readOnly: false,
      description: "Save the plan for the same files and choices you previewed. Returns the report again with jobId and fingerprint. No event type, booking or hold exists until dial.move_in.apply. Change files or choices by undoing this job first with dial.move_in.undo.",
      input: review, outputSchema: objectOutput, classes: ["standard", "sensitive"], clauses, classify: () => [...standard(), sensitive()],
      summary: (args, { named }) => ({ target: { name: "Saved schedule" }, items: [`Save a plan from ${args.files.length} files${named ? ` for the calendar of ${named.name}` : ""}`, "Nothing in the schedule changes yet"] }),
      async run(args, ctx) {
        const { job: { id, state }, ...report } = await answered((async () => {
          const { job: { id } } = await moveIn.prepare(upload(args), chosen(args, ctx),new Date(ctx.now()).toISOString(), agent(ctx));
          return moveIn.agentRead(id, agent(ctx));
        })(), recheck);
        return { result: { ...into(ctx), jobId: id, ...report, state,
          next: "Show the report's notHeld, arrivingChanged and eventTypes to whoever answers for this calendar, then call dial.move_in.apply with jobId and fingerprint." } };
      },
    }),
    nativeTool({
      name: "dial.move_in.apply", title: "Move the saved schedule in", scope, readOnly: false,
      description: "Bring a prepared plan into Dial. Event types arrive as drafts. Bookings hold their times silently: no email, reminder, calendar entry or manage link goes out, because the old scheduler still sends those. Works in steps: while state is applying, call again with a fresh idempotency_key. Only the first step is a decision about live bookings. A yes can come days after you asked, and the plan still holds what the old scheduler held when it was captured, so capture again and apply that catch-up before publishing. If somebody has booked one of its times in Dial meanwhile, the step is refused and says which. When completed, Dial has compared every stored record with the plan. Reversible with dial.move_in.undo.",
      input: saved, outputSchema: objectOutput, classes: ["live", "sensitive", "standard"], clauses,
      // The first step is the decision, and its approval names the whole plan. Later steps finish that same plan.
      // A catch-up that brings no booking, no event type and no payment decides nothing: each difference it finds is asked by itself.
      classify: async (args, ctx) => {
        const { job: { checkpoint }, mode, bookings: count, eventTypes, paymentsToWrite } = await job(args, ctx);
        return checkpoint || mode === "catch-up" && !count.arriving && !paymentsToWrite && !eventTypes.some(type => type.arrives === "draft") ? standard() : [live("Dial bookings"), sensitive()];
      },
      summary: async (args, ctx) => {
        const { bookings: count, eventTypes, notHeld, host, fills = [], capturedAt, paymentsToWrite: payments, job: current } = await job(args, ctx);
        return { target: { id: args.jobId, name: resourceText(host.sourceName) }, items: [
          `Hold ${count.arriving} future bookings silently`, ...fills.map(({ person, bookings, eventTypes: types }) => `For ${resourceText(person.name)}: ${bookings} of those bookings, ${types} event types`),...(capturedAt ? [`As the old scheduler held them on ${hereTime(capturedAt, host.dialTimezone)}; later changes there need a new capture`] : []),`Add ${eventTypes.filter(type => type.arrives === "draft").length} event types as drafts`,
          ...(payments ? [`Write what the old scheduler now says was paid on ${payments} bookings already here`] : []), ...leftOut(notHeld, host.dialTimezone), `${current.checkpoint} of ${current.total} records already in; this covers the rest`, "They arrive in steps: your yes starts the first, and your agent then goes on. Until it says that all are in, some are missing in Dial"] };
      },
      async run(args, ctx) {
        const { capturedAt } = await job(args, ctx);
        const step = moveIn.resume(args.jobId, agent(ctx), batches).catch(async error => {
          const taken = await moveIn.takenSince(args.jobId, agent(ctx));
          if (!taken.length) throw error;
          throw new ToolRefusal("move_in_refused", `Somebody has booked or is holding in Dial, since this plan was reviewed, ${taken.length} of the times it holds: ${taken.slice(0, 5).join(", ")}. Part of the move may be in; the rest is not held.`, {
            next: "Now call dial.move_in.undo until it says undone, then preview and prepare again: those bookings are then listed under notHeld. Agree another time with one of the two people.",
          });
        });
        const result = await answered(step, "Check dial.move_in.status. If a time was taken since the review, undo this job, then preview and prepare again.");
        const { state, checkpoint: done, total } = result.job;
        return { result: { jobId: args.jobId, state, done, total, next: state === "completed"
          ? `${capturedAt ? `This is the old scheduler as captured on ${capturedAt}. Before publishing, capture it again and apply the catch-up. ` : ""}Read dial.move_in.status, and compare dial.bookings.list with your own count. Then record everyone who wants nothing at all from the host with dial.clients.stop. Leave out people who only declined news or offers: Dial sends none by itself, and a stop also ends their booking mail, reminders and new bookings.`
          : "Call dial.move_in.apply again with the same jobId and fingerprint and a fresh idempotency_key." } };
      },
    }),
    nativeTool({
      name: "dial.move_in.status", title: "Check the move and the switch-over", scope, readOnly: true,
      description: "Read saved moves, each old link with the Dial link that replaces it, open differences from the latest catch-up, future bookings Dial does not hold, and what is left before the old scheduler can stop. Dial never changes or contacts the old scheduler.",
      input: z.object({}).strict(), outputSchema: objectOutput, classes: ["sensitive"], clauses, classify: () => [sensitive()],
      async run(_args, ctx) {
        await moveIn.backfill(agent(ctx));
        const now = new Date(ctx.now()), left = await moveIn.leftAtSource(agent(ctx), now.toISOString());
        const [jobs, state] = await Promise.all([moveIn.agentJobs(agent(ctx)), switchOver.read(now, await moveIn.aheadAtSource(left.notHeld, now.toISOString()))]);
        if (!state.imported) return { result: { imported: false, jobs } };
        const [differences, setupFinished] = await Promise.all([moveIn.openDifferences(), hostSetup.completion()]), published = state.eventTypes.some(type => type.status === "published");
        return { result: { ...state, jobs, openDifferences: differences, ...left,
          order: [
            "Have the old account's owner stop new bookings there, so nobody books there and here at once. An old link does not forward to Dial, and turning an event type off closes its link in every mail already sent. Where links are out there, have the owner leave the type on without any available hours and with the Dial link in its description, then open the old link and see that it offers no time and shows the new link. Turn the rest off.",
            "Take a last capture after that. Preview, prepare and apply it as a catch-up, then settle each open difference. If notHeld names someone new in a time you just settled, prepare and apply the same files once more.",
            "Close every time left under notHeld on each event type, for example with dial.event.save_date_override. Dial does not know those people are coming. capturedAt says when each was seen: check that it still stands.",
            "Publish the Dial event types and replace every old link where it is printed or posted.",
            ...(setupFinished ? [] : ["Have the owner sign in to Dial and, on its first page, press Copy booking link and then Finish setup. Until then Dial keeps them on that page: they have no Bookings page and cannot move or cancel a moved-in booking themselves. No tool can do it for them."]),
            `Keep the old account itself open${state.bookings.closableOn ? ` until ${state.bookings.closableOn}` : ""}: it alone sends reminders for moved-in bookings and those Dial does not hold, and serves their change links.`,
          ],
          ...(published ? { warning: "Dial is taking bookings. If the old event types are still on, the same time can be sold twice." } : {}) } };
      },
    }),
    nativeTool({
      name: "dial.move_in.settle", title: "Settle a difference with the old scheduler", scope, readOnly: false,
      description: "Settle one open difference from dial.move_in.status. follow takes the new time of a booking the old scheduler moved. release cancels a booking in Dial that the old scheduler cancelled, and frees its time. keep leaves the Dial booking as it is: use it when the booking was first moved in Dial, so that startAt differs from originalStartAt, and only its old time was then cancelled there. None writes to the invitee, because the old scheduler already told them. It cannot have told a client without an email address: then the answer carries hearsNothing, and somebody has to tell them.",
      input: z.object({ bookingId: z.string().length(26), action: z.enum(["follow", "release", "keep"]) }).strict(),
      outputSchema: objectOutput, classes: ["live", "sensitive"], clauses: [...clauses, "BOOK-010"], classify: () => [live("Dial bookings"), sensitive()],
      target: args => ({ kind: "booking", id: String(args.bookingId) }),
      summary: async args => {
        const difference = await open(args.bookingId), { hostTimezone } = required(await bookings.getForOperator(args.bookingId)), at = (instant: string) => hereTime(instant, hostTimezone);
        return { target: { id: args.bookingId, name: resourceText(difference.name) }, items: [`${args.action}: ${difference.kind} at the old scheduler`,
          `Dial holds ${at(difference.startAt)}`, ...(difference.startAt === difference.originalStartAt ? [] : [`It was moved from ${at(difference.originalStartAt)}; ${args.action === "release" ? "release cancels the new time" : "the new time is the one Dial holds"}`]), ...(difference.sourceStartAt ? [`The old scheduler holds ${at(difference.sourceStartAt)}`] : []), "No message to the invitee"] };
      },
      async run(args, ctx) {
        const difference = await open(args.bookingId), { kind, sourceStartAt, sourceEndAt } = difference;
        const mismatch = (next: string) => new ToolRefusal("action_mismatch", `This booking is ${kind.replace("_", " ")} at the old scheduler, so ${args.action} does not fit.`, { next });
        if (args.action === "follow") {
          if (kind !== "moved" || !sourceStartAt || !sourceEndAt) throw mismatch(kind === "cancelled" ? "Use release or keep." : "Use keep, or have the host change the booking in Dial.");
          if (!await bookings.followImported(args.bookingId, { startAt: sourceStartAt, endAt: sourceEndAt }, "Moved at the old scheduler; followed in Dial without an email.", ctx))
            throw new ToolRefusal("slot_taken", "Dial cannot take the old scheduler's new time without a clash, or Dial has already written to this invitee about the booking.", {
              next: `Look for another booking at ${sourceStartAt} with dial.bookings.list. If that one is under openDifferences too, settle it first. Otherwise move it, or have the host agree a time with this invitee.`,
            });
        } else if (args.action === "release") {
          if (kind !== "cancelled") throw mismatch(kind === "moved" ? "Use follow or keep." : "Use keep, or have the host change the booking in Dial.");
          if (!await moveIn.releasable(args.bookingId)) throw mismatch("Read dial.move_in.status again.");
          required(await bookings.releaseImported(args.bookingId, ctx.person.id, "Cancelled at the source scheduler; released in Dial without an email.", ctx));
          await moveIn.released(args.bookingId);
        } else await moveIn.keep(args.bookingId);
        const booking = required(await bookings.getForOperator(args.bookingId));
        return { result: { bookingId: booking.id, action: args.action, state: booking.state, startAt: booking.occurrence.startAt, endAt: booking.occurrence.endAt, sent: false, ...clientWithout(booking.inviteeEmail) } };
      },
    }),
    nativeTool({
      name: "dial.move_in.undo", title: "Take a move back out", scope, readOnly: false,
      description: "Remove what one saved move added, or discard a plan not yet applied. Records edited, published or booked since stay and are listed. Undo the newest catch-up of an account first, and the first move last; each booking gets back the payment it had. Nobody is told. Works in steps: while state is undoing, call again with a fresh idempotency_key. Only the first step is a decision about every record it added.",
      input: saved, outputSchema: objectOutput, classes: ["standard", "destructive"], clauses,
      // As with apply, the first step is the decision about every record. Later steps finish that same undo.
      classify: async (args, ctx) => {
        const { checkpoint, state } = (await job(args, ctx)).job;
        return checkpoint && !["undoing", "rolling_back"].includes(state) ? [{ class: "destructive", facts: { measure: 1 } }] : standard();
      },
      summary: async (args, ctx) => {
        const current = await job(args, ctx);
        return { target: { id: args.jobId, name: resourceText(current.host.sourceName) }, items: [`Remove up to ${progress(current).done} moved-in records`, "Keep records changed since"] };
      },
      async run(args, ctx) {
        const { total } = progress(await job(args, ctx));
        const result = await answered(moveIn.undo(args.jobId, agent(ctx), undoBatches(total)),"Check dial.move_in.status. Undo a newer catch-up first.");
        return { result: { jobId: args.jobId, state: result.job.state === "rolled_back" ? "undone" : result.job.state === "rolling_back" ? "undoing" : result.job.state, kept: (result.undo?.dispositions ?? []).filter(item => item.disposition === "retained").map(({ entity, reason }) => ({ entity, reason })) } };
      },
    }),
  ];
}
