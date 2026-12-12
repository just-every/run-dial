import { fail } from '../../core/errors.mjs';
import { rerListHeaderField } from './list-headers.mjs';

// The relay's own List-Unsubscribe rule: one or two <https:…>/<mailto:…> entries.
const listEntries = /^[ \t]*<([^<>\s]+)>[ \t]*(?:,[ \t]*<([^<>\s]+)>[ \t]*)?$/;
const relayMailbox = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Match platform c1e3ade01eecd4d027a4f5ed0304d5f6bd7da6bb: src/managed-mail/headers.ts:22.
export function validateRerMessageKey(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 200 || /[^A-Za-z0-9._:-]/.test(value)) fail('invalid_message_key');
}

export function validateRerConfig(config) {
  let url;
  try { url = new URL(config.relayUrl); } catch { fail('rer_relay_url_required'); }
  if (typeof config.relayUrl !== 'string' || url.protocol !== 'https:' ||
      url.username || url.password || config.relayUrl.includes('?') || config.relayUrl.includes('#') ||
      url.href !== config.relayUrl) fail('invalid_rer_relay_url');
}

/** Relay request fields for the headers it supports; it sets Auto-Submitted: auto-generated itself. */
export function rerHeaderFields(headers = {}) {
  const fields = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    const field = rerListHeaderField(lower, value);
    if (field) fields[field] = value;
    else if (lower === 'auto-submitted') {
      if (value.trim().toLowerCase() !== 'auto-generated') {
        fail('unsupported_provider_setting', 'The rer mail relay sets Auto-Submitted: auto-generated and refuses other Auto-Submitted header values.');
      }
    } else if (lower === 'list-unsubscribe') fields.listUnsubscribe = value;
    else if (lower === 'list-unsubscribe-post') {
      if (value !== 'List-Unsubscribe=One-Click') fail('invalid_list_unsubscribe_post');
      fields.listUnsubscribePost = true;
    } else {
      const header = /^[a-z0-9-]+$/.test(lower) && lower.length <= 64 ? `header ${lower}` : 'that header';
      fail('unsupported_provider_setting', `The rer mail relay does not support ${header}; omit it or use a direct mail provider.`);
    }
  }
  let https = false;
  if (fields.listUnsubscribe !== undefined) {
    const entries = fields.listUnsubscribe.length <= 2000 && fields.listUnsubscribe.match(listEntries);
    if (!entries) fail('invalid_list_unsubscribe');
    for (const entry of entries.slice(1).filter(Boolean)) {
      if (/^https:\/\//i.test(entry)) https = true;
      else if (!/^mailto:/i.test(entry) || !relayMailbox.test(entry.slice(7))) fail('invalid_list_unsubscribe');
    }
  }
  if (fields.listUnsubscribePost && !https) fail('invalid_list_unsubscribe_post');
  return fields;
}

export function validateRerMessage(message) {
  if (message.to.length !== 1) fail('rer_one_recipient_required');
  // The relay cannot preserve these features. Refuse them rather than silently
  // dropping recipients, reply-to or attachments, and name which field it refuses.
  const unsupported = ['cc', 'bcc', 'replyTo', 'attachments'].filter(field => message[field] !== undefined);
  if (unsupported.length) {
    fail('unsupported_provider_setting',
      `The rer mail relay does not support ${unsupported.join(', ')}; omit ${unsupported.length === 1 ? 'it' : 'them'} or use a direct mail provider.`);
  }
  rerHeaderFields(message.headers);
  if (!message.subject.trim() || message.subject.length > 200) fail('invalid_subject');
  if (!message.text?.trim() || message.text.length > 65_536 ||
      (message.html !== undefined && message.html.length > 65_536)) fail('invalid_body');
}
