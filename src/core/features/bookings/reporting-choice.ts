/** A bounded category from an event's invitee questions. */
export function isReportingChoice(question: { kind: string; private?: boolean }) {
  return !question.private && (question.kind === "single_choice" || question.kind === "dropdown");
}

/** The unique booking/key index keeps this lookup scoped to the current row. */
export const bookingChoiceSql = `(SELECT json_extract(answer.value_json, '$')
  FROM booking_answers answer
  WHERE answer.booking_id = b.id AND answer.question_key = ?
    AND answer.question_kind IN ('single_choice', 'dropdown')
    AND json_type(answer.value_json) = 'text')`;
