/** Only return known labels, never payload text, addresses or provider keys. */
export type NoticeMetadata = {
  recipientRole: "guest" | "invitee" | "operator" | "person" | null;
  noticeKind: "confirmation" | "reschedule" | "cancellation" | "reminder" | null;
};

/** Suppression is a terminal mail outcome. Keep the reason distinct from a calendar invitation. */
export function deliveryStatusColumns(alias: "d" | "r" = "d") {
  const mail = `${alias}.state='succeeded' AND ${alias}.kind IN ('mail_send','reminder')`;
  const local = `json_extract(${alias}.payload_json,'$.mailSuppressed')=1`;
  const invitation = `json_extract(${alias}.payload_json,'$.confirmationSuppressed')=1`;
  return `CASE WHEN ${mail} AND (${local} OR ${invitation}) THEN 'suppressed' ELSE ${alias}.state END
      AS ${alias === "d" ? "state" : "retryState"},
    CASE WHEN ${mail} AND ${local} THEN 'This copy sends no email.' END
      AS ${alias === "d" ? "suppressionReason" : "retrySuppressionReason"}`;
}

// Both booking history and recovery read the committed command. Guest mail
// uses the invitee transport role, but must never use its manage-link templates.
export const noticeColumns = `
  CASE WHEN d.kind IN ('mail_send','reminder') THEN
    CASE WHEN json_extract(d.payload_json,'$.guest')=1 THEN 'guest'
         WHEN json_type(d.payload_json,'$.personAccess') IS NOT NULL THEN 'person'
         WHEN json_extract(d.payload_json,'$.recipientRole') IN ('invitee','operator')
         THEN json_extract(d.payload_json,'$.recipientRole') END
  END AS recipientRole,
  CASE WHEN d.kind='reminder' THEN 'reminder'
       WHEN d.kind='mail_send' THEN
         CASE WHEN json_extract(d.payload_json,'$.bookingState')='cancelled' THEN 'cancellation'
              WHEN json_extract(d.payload_json,'$.guestNoticeKind') IN ('confirmation','reschedule','cancellation')
              THEN json_extract(d.payload_json,'$.guestNoticeKind')
              WHEN json_extract(d.payload_json,'$.messageKind') IN ('confirmation','reschedule','cancellation')
              THEN json_extract(d.payload_json,'$.messageKind') END
  END AS noticeKind`;
