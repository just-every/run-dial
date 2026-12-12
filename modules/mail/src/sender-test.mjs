/** The caller supplies the authenticated or verified owner's mailbox separately from the message. */
export function sendSenderTest(sender, recipient, { deliveryId, from, replyTo, subject, text, messageKey }) {
  return sender.send({
    deliveryId, from, to: [recipient], subject, text,
    ...(replyTo === undefined ? {} : { replyTo }),
    ...(messageKey === undefined ? {} : { messageKey }),
    headers: { 'Auto-Submitted': 'auto-generated' },
  });
}
