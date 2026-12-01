export const routingConversionStorageKey = "dial-routing-conversion:v1";

/** Only the attribution capability crosses the handoff, in the visitor's tab. */
export function routingConversionForBooking(handle: string, slug: string): string | undefined {
  try {
    const record = JSON.parse(sessionStorage.getItem(routingConversionStorageKey) ?? "null");
    if (record?.path === `/book/${handle}/${slug}`
        && typeof record.token === "string" && /^[A-Za-z0-9_-]{43}$/.test(record.token)) return record.token;
  } catch { /* Storage can be unavailable on a direct booking visit. */ }
}
