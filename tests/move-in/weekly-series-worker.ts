import type { AppBindings } from "../../src/core/app/bindings";
import worker from "./booking-worker";
export { BookingCoordinator } from "./booking-worker";

let waiting = false;
let released = false;

export default {
  fetch(request: Request, env: AppBindings, context: ExecutionContext) {
    const path = new URL(request.url).pathname;
    if (path === "/__weekly-claim-status") return Response.json({ waiting });
    if (path === "/__weekly-claim-release") {
      released = true;
      return Response.json({ released });
    }
    if (!path.endsWith("/recurring-confirm") || request.headers.get("x-test-hold-claim") !== "1") return worker.fetch(request, env, context);
    const db = env.DB;
    // Hold after the ordinary route has verified availability and prepared its
    // writes. Release into the real D1 batch after a second request takes a slot.
    const DB = {
      prepare: db.prepare.bind(db),
      batch: async (statements: D1PreparedStatement[]) => {
        waiting = true;
        for (let attempt = 0; !released && attempt < 1000; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        if (!released) throw new Error("Timed out waiting to release the series claim");
        waiting = false;
        return db.batch(statements);
      },
    } as D1Database;
    return worker.fetch(request, { ...env, DB }, context);
  },
};
