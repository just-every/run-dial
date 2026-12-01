const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const storageKey = (token: string) => `dial:routing-answers:${token}`;

export function routingTokenFromSearch(search: URLSearchParams) {
  const token = search.get("routing");
  return token && tokenPattern.test(token) ? token : undefined;
}

/** The hosted form passes editable answers within its tab, avoiding personal data in URLs. */
export function rememberRoutingAnswers(token: string, answers: Record<string, string>) {
  if (!tokenPattern.test(token)) return;
  try {
    // One handoff per tab. The chosen event's details can reload or change slots.
    const storage = window.sessionStorage;
    for (const key of Object.keys(storage)) if (key.startsWith("dial:routing-answers:")) storage.removeItem(key);
    const prefill = Object.fromEntries(Object.entries(answers).filter(([key]) => key === "name" || key === "email" || key.startsWith("q_")));
    storage.setItem(storageKey(token), JSON.stringify({ answers: prefill, expires: Date.now() + 2 * 60 * 60_000 }));
  } catch { /* A browser that blocks storage can still open and book the event. */ }
}

export function readRoutingAnswers(token: string | undefined): Record<string, string> | undefined {
  if (!token) return;
  try {
    const storage = window.sessionStorage, key = storageKey(token);
    const record = JSON.parse(storage.getItem(key) ?? "null") as { expires: number; answers: Record<string, string> } | null;
    if (record && record.expires > Date.now()) return record.answers;
    storage.removeItem(key);
  } catch { /* Browser storage never supplies booking authority. */ }
}

export function forgetRoutingAnswers(token: string | undefined) {
  if (!token) return;
  try { window.sessionStorage.removeItem(storageKey(token)); }
  catch { /* Browser storage never supplies booking authority. */ }
}
