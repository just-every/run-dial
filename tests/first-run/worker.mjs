import { withFirstRun } from '@runeditrun/rer/modules/first-run';
import { createApp } from '../../src/core/app/hono.ts';
import { defaultEventTypeInput } from '../../src/core/features/event-types/defaults.ts';
import { createServices } from '../../src/core/app/services.ts';
import { parseRuntimeEnvironment } from '../../src/core/shared/runtime-env.ts';
import { applyFirstContent, firstContentHome } from '../../src/core/app/first-content.ts';
import { captureMail } from '../mail-capture.ts';
const app = createApp(undefined, env => createServices(env.DB, parseRuntimeEnvironment(env), env.ASSETS, { mail: captureMail(env.DB) }));
app.get('/api/app/__fixture/defaults', context => context.json(defaultEventTypeInput()));
export default { async fetch(envelope, env, context) {
  const { url, ...init } = await envelope.json();
  const request = new Request(url, init);
  const path = new URL(url).pathname;
  if (path === '/__fixture/first-content' && request.method === 'POST') {
    const { content, hosted } = await request.json();
    const installer = withFirstRun({ fetch: () => new Response(null, { status: 204 }) }, { content, apply: applyFirstContent });
    return installer.fetch(request, hosted ? { ...env, ENVIRONMENT: 'production', MAIL_PROVIDER: 'none' } : env, context);
  }
  const companyHome = await firstContentHome(request, env.DB);
  if (companyHome) return companyHome;
  return app.fetch(request, { ...env,
    ASSETS: { fetch: async () => new Response('Document renderer reached') },
    JOBS: { send: async () => {} },
  }, context);
} };
