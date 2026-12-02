import { createApp } from '../../src/core/app/hono.ts';
import { defaultEventTypeInput } from '../../src/core/features/event-types/defaults.ts';
import { createServices } from '../../src/core/app/services.ts';
import { parseRuntimeEnvironment } from '../../src/core/shared/runtime-env.ts';
import { captureMail } from '../mail-capture.ts';
import { withFirstRun } from '@runeditrun/rer/modules/first-run';
import { applyFirstRun } from '../../src/core/app/first-run.ts';
const app = createApp(undefined, env => createServices(env.DB, parseRuntimeEnvironment(env), env.ASSETS, { mail: captureMail(env.DB) }));
app.get('/api/app/__fixture/defaults', context => context.json(defaultEventTypeInput()));
const handler = { async fetch(envelope, env, context) {
  const { url, ...init } = await envelope.json();
  return app.fetch(new Request(url, init), { ...env,
    ASSETS: { fetch: async () => new Response('Document renderer reached') },
    JOBS: { send: async () => {} },
  }, context);
} };
// FIRST_RUN_CONTENT stands in for src/first-run.json's content, as rer setup writes it.
let worker;
export default { fetch: (envelope, env, context) => (worker ??= env.FIRST_RUN_CONTENT ? withFirstRun(handler, { content: JSON.parse(env.FIRST_RUN_CONTENT), apply: applyFirstRun }) : handler).fetch(envelope, env, context) };
