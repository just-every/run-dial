import { createMailSender, MailValidationError } from "../../../../modules/mail/index.mjs";
import { type MailSender as AuthMailSender } from "../../../../modules/operator-auth/index.mjs";
import type { RuntimeEnvironment } from "../../shared/runtime-env";
import { ProviderFailure } from "../calendar/types";
import type { MailMessage, MailSender, MailSendResult } from "./types";
import { suppressesMail } from "./development";
import { checkMailProvider } from "./connection";
import { checkManagedRelayConfig, managedRelaySender, type BaseMessage, type BaseResult, type BaseSender } from "./managed-relay";

type MailRuntime = Pick<RuntimeEnvironment, "MAIL_PROVIDER" | "MAIL_API_KEY" | "MAIL_FROM" | "MAIL_RELAY_URL" | "MAIL_WEBHOOK_KEY" | "RESEND_API_KEY" | "RESEND_FROM_EMAIL"> & Partial<Pick<RuntimeEnvironment, "ENVIRONMENT" | "APP_URL" | "RER_DEMO">>;
export function mailConfiguration(runtime: MailRuntime) {
  if (runtime.MAIL_PROVIDER) return { provider: runtime.MAIL_PROVIDER, apiKey: runtime.MAIL_API_KEY, from: runtime.MAIL_FROM, relayUrl: runtime.MAIL_RELAY_URL };
  // Existing installed Resend configuration retains its provider and delivery identities.
  return { provider: "resend" as const, apiKey: runtime.RESEND_API_KEY, from: runtime.RESEND_FROM_EMAIL };
}

export function createAuthenticationMail(runtime: RuntimeEnvironment): AuthMailSender | undefined {
  if (suppressesMail(runtime)) {
    const sender = createMailSender({ provider: "development", mode: "development" }, {}) as BaseSender;
    return { async send(message) {
      await sender.send(message);
      // Hosted demos use an HTTPS origin; their mocked send is still accepted.
      return { status: "accepted", provider: "development", providerMessageId: null };
    } };
  }
  if (runtime.MAIL_PROVIDER === "development") throw new Error("Development mail is unavailable outside a loopback development install or demo mode");
  const config = mailConfiguration(runtime);
  // Mail off (MAIL_PROVIDER=none, rer's mail-off deploy): every send is refused at once and the owner signs in with `rer signin`.
  if (config.provider === "none") return { async send() { return { status: "rejected", provider: "none", providerMessageId: null, code: "mail_off" }; } } as AuthMailSender;
  if (!config.apiKey || !config.from) return undefined;
  if (config.provider === "rer") {
    const sender = managedRelaySender({ apiKey: config.apiKey, relayUrl: config.relayUrl }, fetch);
    return sender;
  }
  return createMailSender({ provider: config.provider, apiKey: config.apiKey, mode: "production" }) as BaseSender;
}

export class BaseMailSender implements MailSender {
  constructor(private readonly db: D1Database | undefined, private readonly runtime: MailRuntime, private readonly request: typeof fetch = fetch) {}
  async checkConnection() {
    const config = mailConfiguration(this.runtime);
    if (suppressesMail(this.runtime)) {
      return { checkedAt: new Date().toISOString() };
    }
    if (config.provider === "none") throw new ProviderFailure("mail_off", false);
    if (!config.from) throw new ProviderFailure("missing_configuration", false);
    if (config.provider === "rer") {
      // The relay has no read-only route: a check reads local configuration and what real sends last met, and calls nothing.
      const result = checkManagedRelayConfig({ apiKey: config.apiKey, relayUrl: config.relayUrl });
      const held = await this.db?.prepare("SELECT unhealthy_code AS code FROM provider_connection_health WHERE provider = 'rer' AND status = 'unhealthy'").first<{ code: string | null }>();
      if (held?.code === "unauthorized" || held?.code === "forbidden" || held?.code === "provider_unavailable") throw new ProviderFailure(held.code, held.code === "provider_unavailable");
      return result;
    }
    return checkMailProvider(config as { provider: "resend" | "sendgrid"; apiKey?: string; from?: string }, this.request);
  }
  async send(message: MailMessage): Promise<MailSendResult> {
    const config = mailConfiguration(this.runtime);
    if (config.provider === "none" && !suppressesMail(this.runtime)) throw new ProviderFailure("mail_off", false);
    if ((!config.apiKey && !suppressesMail(this.runtime)) || !config.from) throw new ProviderFailure("missing_configuration", false);
    const sender = suppressesMail(this.runtime) || config.provider === "none"
      ? createMailSender({ provider: "development", mode: "development" }, {}) as BaseSender
      : config.provider === "rer" ? managedRelaySender({ apiKey: config.apiKey, relayUrl: config.relayUrl }, this.request)
      : createMailSender({ provider: config.provider, mode: "production", apiKey: config.apiKey }, { fetch: this.request }) as BaseSender;
    const wire: BaseMessage = { deliveryId: message.idempotencyKey, from: config.from, to: [message.to], subject: message.subject, text: message.text,
      ...(message.html ? { html: message.html } : {}), ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      ...(message.attachments?.length ? { attachments: message.attachments.map((attachment) => ({ filename: attachment.filename,
        contentType: attachment.contentType ?? "application/octet-stream", content: Uint8Array.from(atob(attachment.contentBase64), (char) => char.charCodeAt(0)) })) } : {}) };
    if (["sendgrid", "rer"].includes(config.provider) && !suppressesMail(this.runtime)) return this.sendOnce(sender, wire, config.provider === "rer" ? message.kind : undefined);
    const result = await sender.send(wire);
    if (result.status === "development" && suppressesMail(this.runtime)) return { providerMessageId: null };
    return checkedResult(result, true);
  }

  /** SendGrid and the RER relay have no idempotency facility. A durable admission precedes invocation;
   * unknown outcomes and process loss never become an automatic second send. */
  private async sendOnce(sender: BaseSender, wire: BaseMessage, kind: MailMessage["kind"]): Promise<MailSendResult> {
    if (!this.db) throw new ProviderFailure("missing_configuration", false);
    // The label is not part of the message's identity: a release without it can still finish this delivery.
    const bytes = new TextEncoder().encode(JSON.stringify(wire, (_key, value) => value instanceof Uint8Array ? Array.from(value) : value));
    const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const now = new Date().toISOString();
    const inserted = await this.db.prepare("INSERT INTO base_mail_dispatch(delivery_id,payload_hash,state,updated_at) VALUES(?,?,'invoking',?) ON CONFLICT(delivery_id) DO UPDATE SET state='invoking',updated_at=excluded.updated_at WHERE base_mail_dispatch.state='rate_limited' AND base_mail_dispatch.payload_hash=excluded.payload_hash RETURNING delivery_id")
      .bind(wire.deliveryId, fingerprint, now).all();
    if (!inserted.results.length) {
      const old = await this.db.prepare("SELECT payload_hash,state,provider_message_id FROM base_mail_dispatch WHERE delivery_id=?").bind(wire.deliveryId).first<{ payload_hash: string; state: string; provider_message_id: string | null }>();
      if (old?.payload_hash !== fingerprint) throw new ProviderFailure("invalid_delivery_payload", false);
      if (old.state === "accepted") return { providerMessageId: old.provider_message_id };
      throw new ProviderFailure(old.state === "rejected" ? "permanent_delivery_failure" : "mail_outcome_unknown", false);
    }
    let result: BaseResult;
    try { result = await sender.send({ ...wire, ...(kind ? { kind } : {}) }); }
    catch (error) {
      // Base validation rejects before invoking the provider. It is a definite
      // failure, including relay features the assigned transport cannot carry.
      if (error instanceof MailValidationError) {
        await this.db.prepare("UPDATE base_mail_dispatch SET state='rejected',updated_at=? WHERE delivery_id=?")
          .bind(new Date().toISOString(), wire.deliveryId).run();
        throw new ProviderFailure("permanent_delivery_failure", false);
      }
      throw new ProviderFailure("mail_outcome_unknown", false);
    }
    await this.db.prepare("UPDATE base_mail_dispatch SET state=?,provider_message_id=?,updated_at=? WHERE delivery_id=?")
      .bind(result.status, result.providerMessageId, new Date().toISOString(), wire.deliveryId).run();
    return checkedResult(result, false);
  }
}
function checkedResult(result: BaseResult, idempotent: boolean): MailSendResult {
  if (result.status === "accepted") return { providerMessageId: result.providerMessageId };
  if (result.status === "rate_limited") throw new ProviderFailure("quota_exhausted", true, result.retryAfterSeconds);
  if (result.code === "unauthorized") throw new ProviderFailure("unauthorized", false);
  if (result.code === "forbidden") throw new ProviderFailure("forbidden", false, undefined, false, result.refusal);
  if (result.status === "uncertain") throw new ProviderFailure(idempotent ? "provider_unavailable" : "mail_outcome_unknown", idempotent, undefined, result.code === "provider_unavailable");
  throw new ProviderFailure("permanent_delivery_failure", false);
}
