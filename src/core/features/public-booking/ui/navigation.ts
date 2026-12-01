import { routingTokenFromSearch } from "../../routing/client";
import { appendLinkContext } from "./link-context";
import { routingVisitFragmentPrefix } from "../../../shared/routing-handoff";

/** Embedded navigation retains the explicitly supplied parent without reading browser state during SSR. */
export function bookingPath(handle: string, slug: string, suffix: "" | "/details" | "/confirmed" | "/request", embedded: boolean, params: Record<string, string> = {}, currentSearch = "") {
  const search = new URLSearchParams(params);
  const current = new URLSearchParams(currentSearch);
  for (const key of ["lang", "clock"]) {
    const value = current.get(key);
    if (value && !search.has(key)) search.set(key, value);
  }
  if (suffix !== "/confirmed") {
    const link = current.get("link");
    if (link) search.set("link",link);
    const intake = intakeReference(current);
    if (intake && suffix !== "/request") search.set("intake", intake);
    const routing = routingTokenFromSearch(current);
    if (routing && suffix !== "/request") search.set("routing", routing);
    appendLinkContext(search, currentSearch);
    for (const key of ["week", "day", "timezone"]) {
      const value = current.get(key);
      if (value && !search.has(key)) search.set(key, value);
    }
  }
  if (embedded) {
    const parent = current.get("parent") ?? "";
    search.set("parent", parent);
    return `/embed/${handle}/${slug}${suffix}?${search.toString()}#dial-parent=${encodeURIComponent(parent)}`;
  }
  const query = search.toString();
  return `/book/${handle}/${slug}${suffix}${query ? `?${query}` : ""}`;
}

/** Keep the same routed visit when choosing another time after a failed claim. */
export function routedBookingPath(path: string) {
  const fragment = window.location.hash;
  return path.startsWith("/book/") && fragment.startsWith(routingVisitFragmentPrefix) ? path + fragment : path;
}

export function manageToken(url: string) {
  try { return new URL(url, "https://dial.invalid").pathname.split("/").at(-1) || undefined; }
  catch { return undefined; }
}

export function embedManageUrl(url: string, currentSearch: string) {
  const token = manageToken(url);
  const parent = new URLSearchParams(currentSearch).get("parent") ?? "";
  return token ? `/embed/manage/${encodeURIComponent(token)}?parent=${encodeURIComponent(parent)}#dial-parent=${encodeURIComponent(parent)}` : "/";
}

/** An opaque browser draft reference, without any submission or booking authority. */
export function intakeReference(search: URLSearchParams) {
  const value = search.get("intake");
  return value && /^[0-9A-Z]{26}$/.test(value) ? value : undefined;
}
