import { iconHead } from '../operator-auth/icon-head.mjs';
import { securityHeaders } from '../operator-auth/http.mjs';
// The page is public until the signed claim is posted and verified, so it never carries the configured owner address:
// the address shown is the one in the claim the opener hands this window.
export function confirmationPage(config, head = false, reviewBeforeClaim = false) {
  const nonce = btoa(crypto.randomUUID());
  const issuer = JSON.stringify(config.issuer).replaceAll('<', '\\u003c');
  const script = `const issuer=${issuer};const source=window.opener;const form=document.querySelector('form');const message=document.querySelector('[role=status]');let received=false;
window.addEventListener('message', event => {
  const data = event.data;
  if (received || !source || event.source !== source || event.origin !== issuer ||
      data?.type !== 'rer-owner-claim' || typeof data.token !== 'string' || data.token.length > 8192) return;
  received = true;
  form.elements.token.value = data.token;
  if (typeof data.displayName === 'string' && data.displayName.trim() && data.displayName.length <= 100) {
    form.elements.displayName.value = data.displayName.trim();
  }
  window.opener = null;
  ${reviewBeforeClaim ? `try {
    const payload = data.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claim = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload), c => c.charCodeAt(0))));
    if (typeof claim.email === 'string') document.getElementById('email').value = claim.email;
  } catch {}
  form.querySelector('button').disabled = false;
  message.textContent = 'Ready to claim your workspace.';` : `message.textContent = 'Claiming your workspace…';
  form.requestSubmit();`}
});
if(source)source.postMessage({type:'rer-owner-claim-ready'},issuer);else message.textContent='Open this confirmation from your installation in Run Edit Run.';`;
  const headers = { ...securityHeaders(), 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'strict-origin',
    'Content-Security-Policy': `default-src 'none'; img-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` };
  return new Response(head ? null : `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Claim your workspace</title>${iconHead}<style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui;background:#f5f7fb;color:#182130}main{max-width:32rem;margin:8vh auto;padding:2rem}label{display:block;margin:1rem 0 .3rem}input,button{width:100%;font:inherit;padding:.7rem;border:1px solid #687385;border-radius:.4rem}button{margin-top:1.5rem;background:#183dad;color:white}button:disabled{background:#566274}h1{font-size:2rem;line-height:1.2}p{overflow-wrap:anywhere}</style></head><body><main><h1>Claim your workspace</h1><p>${reviewBeforeClaim ? 'Confirm to create your owner account and sign in.' : 'Your authorized installation will open your workspace.'}</p><form method="post" action="/auth/owner-claim">${reviewBeforeClaim ? '<label for="email">Owner email</label><input id="email" type="email" value="" placeholder="Shown when your claim arrives" readonly><label for="name">Your name</label><input id="name" name="displayName" autocomplete="name" maxlength="100" value="Owner" required><button disabled>Claim your workspace</button>' : '<input type="hidden" name="displayName" value="Owner">'}<input type="hidden" name="token"></form><p role="status">Waiting for your secure claim.</p></main><script nonce="${nonce}">${script}</script></body></html>`, { headers });
}
