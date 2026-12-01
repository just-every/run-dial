import { readLimitedBody } from "../../shared/http";
import { davBody, invalidDav, readMultistatus } from "./caldav-xml";
import { ProviderFailure } from "./types";

export type CaldavLogin = { server: string; username: string; password: string };

export function caldavServer(value: string | undefined, development: boolean) {
  if (!value) return;
  const url = new URL(value);
  const local = development && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) return;
  return url.href;
}

export class CaldavHttp {
  private readonly authorization: string;
  private readonly origin: string;

  constructor(readonly server: string, credentials: string, private readonly request: typeof fetch) {
    const login = JSON.parse(credentials) as CaldavLogin;
    if (login.server !== server) throw new ProviderFailure("reauthorization_required", false);
    this.origin = new URL(server).origin;
    this.authorization = "Basic " + btoa(Array.from(new TextEncoder().encode(`${login.username}:${login.password}`), value => String.fromCharCode(value)).join(""));
  }

  url(value: string, base = this.server) {
    let url;
    try { url = new URL(value, base); } catch { invalidDav(); }
    if (url.origin !== this.origin || url.username || url.password || url.hash || url.search || url.href.length > 1024) invalidDav();
    return url;
  }

  async xml(url: URL, method: "PROPFIND" | "REPORT", element: string, body: string, depth: "0" | "1", redirect = false) {
    const result = await this.send(url, method, {
      headers: { depth, "content-type": "application/xml; charset=utf-8" },
      body: davBody(element, body),
    }, { read: true, redirect });
    if (result.status !== 207) invalidDav();
    return readMultistatus(result.body).map(entry => ({ ...entry, href: this.url(entry.href, result.url.href).href }));
  }

  async send(url: URL, method: string, init?: RequestInit, options?: { read?: boolean; missing?: boolean; redirect?: boolean }) {
    const signal = AbortSignal.timeout(10_000);
    try {
      const request = this.request;
      let current = url;
      for (let redirects = 0; redirects <= 3; redirects++) {
        this.url(current.href);
        const headers = new Headers(init?.headers);
        headers.set("authorization", this.authorization);
        const response = await request(current, { ...init, method, headers, signal, redirect: "manual" });
        if (options?.redirect && [301, 302, 307, 308].includes(response.status)) {
          const location = response.headers.get("location");
          if (!location) invalidDav();
          current = this.url(location, current.href);
          await response.body?.cancel();
          continue;
        }
        if (options?.missing && [404, 410].includes(response.status)) {
          await response.body?.cancel();
          return { status: response.status, body: "", headers: response.headers, url: current };
        }
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status === 401) throw new ProviderFailure("reauthorization_required", false);
          if (response.status === 403) throw new ProviderFailure("forbidden", false);
          if ([409, 412].includes(response.status)) throw new ProviderFailure("provider_write_conflict", true);
          if (response.status === 429) throw new ProviderFailure("quota_exhausted", true);
          throw new ProviderFailure("provider_unavailable", response.status >= 500);
        }
        const body = options?.read ? await readLimitedBody(response, 4 * 1024 * 1024) : undefined;
        if (!options?.read) await response.body?.cancel();
        if (options?.read && !body) invalidDav();
        return { status: response.status, body: body ? new TextDecoder().decode(body) : "", headers: response.headers, url: current };
      }
      return invalidDav();
    } catch (error) {
      if (error instanceof ProviderFailure) throw error;
      if (signal.aborted) throw new ProviderFailure("provider_timeout", true);
      throw new ProviderFailure("provider_unavailable", true);
    }
  }
}
