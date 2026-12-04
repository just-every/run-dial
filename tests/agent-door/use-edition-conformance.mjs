import { registerHooks } from 'node:module';

// Rer 0.2.190's host boots the real Worker. Use Dial's audited conformance
// copy for its cursor-aware assertions until the published verifier pages reviews.
const host = import.meta.resolve('@runeditrun/rer/internal/cli/agent-door.mjs');
const publishedSuite = new URL('../modules/agent-door/conformance/index.mjs', host).href;
const editionSuite = new URL('../../modules/agent-door/conformance/index.mjs', import.meta.url).href;

registerHooks({
 resolve(specifier, context, nextResolve) {
  const resolved = nextResolve(specifier, context);
  return context.parentURL === host && resolved.url === publishedSuite
   ? nextResolve(editionSuite, context)
   : resolved;
 },
});
