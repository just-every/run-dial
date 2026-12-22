// Types for index.mjs, so a seed that vendors this module types a send with every field it accepts and declares
// nothing of its own. The send path is typed in full; the other exports stay `any` until a seed needs their shapes.

export type MailProvider = 'sendgrid' | 'resend' | 'cloudflare' | 'rer' | 'development' | 'messaging';

export interface MailConfig {
  provider: MailProvider;
  mode: 'production' | 'development' | 'test';
  apiKey?: string;
  accountId?: string;
  /** provider 'rer': the Business relay's https send URL (mail.sender's MAIL_RELAY_URL). */
  relayUrl?: string;
  serviceOrigin?: string;
  installId?: string;
  kid?: string;
  signingKey?: string;
}

type CloudflareEmailAddress = string | { email: string; name: string };

export interface CloudflareEmailMessage {
  from: CloudflareEmailAddress;
  to: CloudflareEmailAddress[];
  cc?: CloudflareEmailAddress[];
  bcc?: CloudflareEmailAddress[];
  replyTo?: CloudflareEmailAddress;
  subject: string;
  text?: string;
  html?: string;
  headers?: Record<string, string>;
  attachments?: { filename: string; type: string; content: string; disposition: 'attachment' | 'inline'; contentId?: string }[];
}

export interface CloudflareEmailBinding {
  send(message: CloudflareEmailMessage): Promise<{ messageId: string }>;
}

export interface MailDependencies {
  EMAIL?: CloudflareEmailBinding;
  fetch?: typeof fetch;
  clock?: () => number;
  timeoutMilliseconds?: number;
  outbox?: object;
  serviceBinding?: object;
  [name: string]: unknown;
}

export interface MailAttachment {
  filename: string;
  contentType: string;
  content: Uint8Array;
  disposition?: 'attachment' | 'inline';
  contentId?: string;
}

export interface MailMessage {
  deliveryId: string;
  from: string;
  to: string[];
  subject: string;
  /** At least one of text and html; the relay requires text. */
  text?: string;
  html?: string;
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  headers?: Record<string, string>;
  attachments?: MailAttachment[];
  unsubscribe?: { url: string; mailto?: string; oneClick?: boolean };
  customArgs?: Record<string, string>;
  asmGroupId?: number;
  subscriptionTracking?: boolean;
  /** What the mail is. 'rer' and 'messaging' act on it (the relay's guide says which is which); other providers ignore it. */
  kind?: 'auth' | 'transactional' | 'bulk';
  /** provider 'messaging' only: an RFC 3339 time. */
  expiresAt?: string;
  /** providers 'rer' and 'development': the relay sends one message per key (1 to 200 of A-Z a-z 0-9 . _ : -). */
  messageKey?: string;
}

export interface MailSendResult {
  provider: MailProvider;
  status: 'accepted' | 'rejected' | 'rate_limited' | 'uncertain' | 'development';
  providerMessageId: string | null;
  code?: string;
  recipientResults?: { recipient: string; status: 'accepted' | 'rejected' | 'rate_limited' | 'uncertain' }[];
}

export interface MailSender {
  send(message: MailMessage): Promise<MailSendResult>;
  /** provider 'messaging' only. */
  reconcile?(deliveryId: string): Promise<unknown>;
  /** provider 'messaging' only. */
  erase?(address: string): Promise<unknown>;
}

export function createMailSender(config: MailConfig, dependencies?: MailDependencies): MailSender;
/** Sends ordinary test mail to the trusted recipient supplied by the caller. */
export function sendSenderTest(sender: Pick<MailSender, 'send'>, recipient: string,
  message: Pick<MailMessage, 'deliveryId' | 'from' | 'replyTo' | 'subject' | 'messageKey'> & { text: string }): Promise<MailSendResult>;
/** Sends only to ownerEmail, through the relay. */
export function createOwnerRelaySender(settings: { ownerEmail: string; relayUrl: string; apiKey: string }, dependencies?: MailDependencies): Pick<MailSender, 'send'>;

export class MailValidationError extends Error { readonly code: string }
export class DevelopmentOutboxError extends Error { readonly code: 'development_outbox_failed'; readonly retryable: true }

export const serializeSendGridMessage: any;
export const verifyWebhook: any;
export const MAX_WEBHOOK_BYTES: number;
export const createDeliveryEventIntake: any;
export const createD1EventStore: any;
export const normalizeInbound: any;
export const createResendAttachmentFetcher: any;
export const mailDoctor: any;
export const applyUnsubscribeHeaders: any;
