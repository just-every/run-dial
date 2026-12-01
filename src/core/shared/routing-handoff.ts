export const routingConversionStorageKey = "dial-routing-conversion:v1";
export const routingVisitFragmentPrefix = "#dial-routing=";

/** Tie a conversion to this visit without putting its token in the URL. */
export function markRoutedBookingVisit(path: string, token?: string): string {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return "";
  try {
    const fragment = routingVisitFragmentPrefix + crypto.randomUUID();
    sessionStorage.setItem(routingConversionStorageKey, JSON.stringify({ path, fragment, token }));
    return fragment;
  } catch { return ""; }
}

/** The fragment identifies the routed visit. Only this tab holds the capability. */
export function routingConversionForBooking(handle: string, slug: string, fragment: string): string | undefined {
  if (!fragment.startsWith(routingVisitFragmentPrefix)) return;
  try {
    const record = JSON.parse(sessionStorage.getItem(routingConversionStorageKey) ?? "null");
    if (record?.path === `/book/${handle}/${slug}` && record.fragment === fragment
        && typeof record.token === "string" && /^[A-Za-z0-9_-]{43}$/.test(record.token)) return record.token;
  } catch { /* Storage can be unavailable on a direct booking visit. */ }
}
