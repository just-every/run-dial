import { AuthStore } from './accounts/store.mjs';
import { configure } from './config.mjs';
import { AuthError } from './errors.mjs';
import { securityHeaders } from './http.mjs';
import { readInput } from './input.mjs';
import { MAIL_PROOF_PATH, MAIL_PROOF_PROTOCOL, ownerMailProof } from './mail-proof.mjs';
import { rejectedResponse } from './rejected-response.mjs';

const json = (value, status = 200) => Response.json(value, { status, headers: securityHeaders() });

export async function mailProofRoute(request, url, proof) {
  if (!proof || url.search) return json({ error: 'not_found' }, 404);
  if (request.method === 'HEAD') return new Response(null, { headers: { ...securityHeaders(),
    'rer-mail-proof': MAIL_PROOF_PROTOCOL, 'rer-mail-proof-availability': proof.availability(request) } });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  return json(await proof.send(request, await readInput(request)));
}

// Older editions can keep their copied auth dispatcher and mount just this route
// from their rer pin. Read the edition's actual sender only for a proof request.
export function createOwnerMailProofHandler(optionsFor) {
  return async (request, env) => {
    const url = new URL(request.url);
    if (url.pathname !== MAIL_PROOF_PATH) return null;
    let response;
    try {
      const { db, config, mailSender, mailProofDeployment } = optionsFor(env);
      const proof = ownerMailProof({ config: configure(config), store: new AuthStore(db),
        clock: Date.now, mailSender, deployment: mailProofDeployment });
      response = await mailProofRoute(request, url, proof);
    } catch (error) {
      response = error instanceof AuthError ? json({ error: error.code }, error.status) : json({ error: 'auth_unavailable' }, 503);
    }
    return rejectedResponse(request, response);
  };
}
