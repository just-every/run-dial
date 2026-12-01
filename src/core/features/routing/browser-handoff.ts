export const routingHandoffStorageKey = "dial-external-routing:v1";

/** The same-origin handoff keeps its capability in the visitor's tab. */
export function routingNonceForBooking(handle: string, slug: string): string | undefined {
  try {
    const record = JSON.parse(sessionStorage.getItem(routingHandoffStorageKey) ?? "null");
    if (record?.stage === "done" && typeof record.target === "string"
        && record.target.split("?")[0] === `/book/${handle}/${slug}`
        && typeof record.nonce === "string" && /^[A-Za-z0-9_-]{43}$/.test(record.nonce)) return record.nonce;
  } catch { /* Storage can be unavailable on a direct booking visit. */ }
}
