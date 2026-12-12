import { fail } from '../../core/errors.mjs';
import { safeProviderMessageId, sendResult } from '../../core/transport.mjs';
import { encodeBase64, parseAddress } from '../../core/validation.mjs';

function address(value) {
  const { email, name } = parseAddress(value);
  return name === undefined ? email : { email, name };
}

const rateLimits = new Set(['E_RATE_LIMIT_EXCEEDED', 'E_DAILY_LIMIT_EXCEEDED']);
const refusals = new Set([
  'E_VALIDATION_ERROR', 'E_FIELD_MISSING', 'E_TOO_MANY_RECIPIENTS', 'E_TOO_MANY_ATTACHMENTS',
  'E_SENDER_NOT_VERIFIED', 'E_SENDER_DOMAIN_NOT_AVAILABLE', 'E_SENDER_DOMAIN_NOT_CONFIGURED',
  'E_EMAIL_SENDING_NOT_READY', 'E_RECIPIENT_NOT_ALLOWED', 'E_RECIPIENT_PLAN_RESTRICTED',
  'E_RECIPIENT_SUPPRESSED', 'E_ACCOUNT_SUSPENDED', 'E_CONTENT_TOO_LARGE',
  'E_HEADER_NOT_ALLOWED', 'E_HEADER_USE_API_FIELD', 'E_HEADER_VALUE_INVALID',
  'E_HEADER_VALUE_TOO_LONG', 'E_HEADER_NAME_INVALID', 'E_HEADERS_TOO_LARGE', 'E_HEADERS_TOO_MANY',
]);

export async function sendWithEmailBinding(binding, message) {
  const body = { from: address(message.from), to: message.to.map(address), subject: message.subject };
  for (const field of ['text', 'html', 'headers']) if (message[field] !== undefined) body[field] = message[field];
  for (const field of ['cc', 'bcc']) if (message[field] !== undefined) body[field] = message[field].map(address);
  if (message.replyTo !== undefined) body.replyTo = address(message.replyTo);
  if (message.attachments !== undefined) body.attachments = message.attachments.map(attachment => {
    if (attachment.contentId !== undefined && attachment.disposition !== 'inline') fail('cloudflare_unsupported_attachment_content_id');
    return {
      filename: attachment.filename, type: attachment.contentType,
      content: encodeBase64(attachment.content), disposition: attachment.disposition ?? 'attachment',
      ...(attachment.contentId === undefined ? {} : { contentId: attachment.contentId }),
    };
  });

  // The binding acknowledges a message ID. It does not return per-recipient outcomes.
  let response;
  try { response = await binding.send(body); }
  catch (error) {
    const code = error?.code;
    if (rateLimits.has(code)) return sendResult('cloudflare', 'rate_limited', null, 'cloudflare_rate_limited');
    if (code === 'E_RECIPIENT_PLAN_RESTRICTED') return sendResult('cloudflare', 'rejected', null, 'cloudflare_recipient_plan_restricted');
    if (error instanceof TypeError || refusals.has(code)) return sendResult('cloudflare', 'rejected', null, 'cloudflare_provider_error');
    return sendResult('cloudflare', 'uncertain', null, 'cloudflare_transport_failed');
  }
  const id = safeProviderMessageId(response?.messageId);
  return id === null ? sendResult('cloudflare', 'uncertain', null, 'cloudflare_invalid_response') : sendResult('cloudflare', 'accepted', id);
}
