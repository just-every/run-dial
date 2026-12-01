export const callback = chrome.identity.getRedirectURL("dial");

export function workspaceOrigin(value) {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || !(url.protocol === "https:" || (local && url.protocol === "http:"))) {
    throw new Error("Enter the HTTPS address of your Dial workspace.");
  }
  return url.origin;
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function signIn(origin, clientId) {
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const url = new URL("/app/settings", origin);
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: callback, response_type: "code",
    scope: "offered-times:write", state, code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: "S256" });
  url.hash = "api-credentials";
  const returned = await chrome.identity.launchWebAuthFlow({ url: url.href, interactive: true });
  const reply = new URL(returned);
  if (reply.origin + reply.pathname !== callback || reply.searchParams.get("state") !== state) {
    throw new Error("Dial could not verify this sign-in. Start again.");
  }
  const code = reply.searchParams.get("code");
  if (reply.searchParams.has("error") || !code) throw new Error("Access was declined.");
  const response = await fetch(origin + "/api/oauth/token", { method: "POST", credentials: "omit", redirect: "error",
    body: new URLSearchParams({ client_id: clientId, grant_type: "authorization_code", redirect_uri: callback, code, code_verifier: verifier }) });
  if (!response.ok) throw new Error("The sign-in expired or was refused. Start again.");
  const { access_token } = await response.json();
  const session = { origin, accessToken: access_token };
  await chrome.storage.session.set({ session });
  return session;
}

export async function request(session, path, options = {}) {
  const response = await fetch(session.origin + path, { ...options, credentials: "omit", redirect: "error", cache: "no-store",
    headers: { ...options.headers, Authorization: "Bearer " + session.accessToken } });
  if (response.status === 401) {
    throw Object.assign(new Error("Your Dial access has expired or was revoked. Sign in again."), { status: 401 });
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "Dial could not complete the request.");
  return data;
}
