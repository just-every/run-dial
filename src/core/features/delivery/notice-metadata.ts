/** Only return known labels, never payload text, addresses or provider keys. */
export type NoticeMetadata = {
  recipientRole: "guest" | "invitee" | "operator" | "person" | null;
  noticeKind: "confirmation" | "reschedule" | "cancellation" | "reminder" | null;
};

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
