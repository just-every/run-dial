import type { AppBindings } from "../../src/core/app/bindings";

/** Only the clock and Queue transport are controlled; invoke the Worker's real exports. */
export async function deliveryCron(request: Request, env: AppBindings, worker: {
  scheduled(controller: ScheduledController, env: AppBindings): Promise<void>;
  queue(batch: MessageBatch<unknown>, env: AppBindings): Promise<void>;
}) {
  const { now } = await request.json<{now:string}>();
  const timestamp = Date.parse(now);
  if (!Number.isFinite(timestamp)) return new Response(null,{status:400});
  const WallDate = Date;
  const jobs: unknown[] = [];
  const bindings = { ...env, JOBS: {
    async send(body: unknown) { jobs.push(body); },
    async sendBatch(messages: MessageSendRequest[]) { jobs.push(...messages.map(message => message.body)); },
  } as Queue };
  let acknowledged = 0;
  try {
    globalThis.Date = class extends WallDate {
      constructor(value?: string | number) { super(value === undefined ? timestamp : value); }
      static now() { return timestamp; }
    } as DateConstructor;
    await worker.scheduled({ scheduledTime:timestamp,cron:"* * * * *",noRetry() {} },bindings);
    // Deliver every message the producer actually dispatched, without selecting outbox rows here.
    for (let index = 0; index < jobs.length; index += 10) {
      await worker.queue({ queue:"dial-booking-wire-jobs", messages:jobs.slice(index,index+10).map((body,offset) => ({
        id:String(index+offset),timestamp:new Date(),body,attempts:1,
        ack() { acknowledged += 1; }, retry() { throw new Error("Unexpected Queue retry"); },
      })), ackAll() { throw new Error("Unexpected batch acknowledgment"); }, retryAll() { throw new Error("Unexpected batch retry"); } },bindings);
    }
    return Response.json({ enqueued:jobs.length,acknowledged });
  } finally { globalThis.Date = WallDate; }
}
