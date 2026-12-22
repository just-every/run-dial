import { createMailSender } from "../../../../modules/mail/index.mjs";
import { recordedRefusal } from "../../shared/mail-refusals";
import { ProviderFailure } from "../calendar/types";

export type BaseMessage = { deliveryId: string; from: string; to: string[]; subject: string; text: string; html?: string; replyTo?: string; headers?: Record<string, string>; kind?: "auth" | "transactional" | "bulk"; attachments?: { filename: string; contentType: string; content: Uint8Array }[] };
export type BaseResult = { status: "accepted" | "development" | "rejected" | "rate_limited" | "uncertain"; provider: string; providerMessageId: string | null; code?: string; refusal?: string; retryAfterSeconds?: number };
export type BaseSender = { send(message: BaseMessage): Promise<BaseResult> };
type RelayConfig = { apiKey?: string; relayUrl?: string };

/** Base owns serialization and transport. Keep only safe response metadata for Dial's queue. */
export function managedRelaySender(config: RelayConfig, request: typeof fetch): BaseSender {
  // Validate even when used only for readiness, before any credential can leave.
  createMailSender({ provider: "rer", mode: "production", ...config });
  return { async send(message) {
    let status: number | undefined, retryAfterSeconds: number | undefined, refusal: string | undefined;
    const sender = createMailSender({ provider: "rer", mode: "production", ...config }, { fetch: async (url, init) => {
      const response = await request(url, init);
      status = response.status;
      const value = response.headers.get("Retry-After");
      if (status === 429 && value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))) retryAfterSeconds = Math.min(Number(value), 86_400);
      if (status === 402 || status === 403) refusal = recordedRefusal(await response.clone().json().catch(() => undefined));
      return response;
    } }) as BaseSender;
    const result = await sender.send(message);
    const code = status === 401 ? "unauthorized" : status === 402 || status === 403 ? "forbidden" : status !== undefined && status >= 500 ? "provider_unavailable" : undefined;
    return { ...result, ...(code ? { code } : {}), ...(refusal ? { refusal } : {}), ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) };
  } };
}

/** The relay has no read-only route, so nothing is sent to it to check it: a check reads only local configuration
 * (key, relay URL, from). Relay health is recorded from real sends' outcomes. */
export function checkManagedRelayConfig(config: RelayConfig) {
  try { managedRelaySender(config, fetch); }
  catch { throw new ProviderFailure("missing_configuration", false); }
  return { checkedAt: new Date().toISOString() };
}
