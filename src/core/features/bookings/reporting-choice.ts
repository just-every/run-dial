/** A bounded category from an event's invitee questions. */
export function isReportingChoice(question: { kind: string; private?: boolean }) {
  return !question.private && (question.kind === "single_choice" || question.kind === "dropdown");
}

/** The unique booking/key index keeps this lookup scoped to the current row. */
export const bookingChoiceSql = `(SELECT json_extract(answer.value_json, '$')
  FROM booking_answers answer
  WHERE answer.booking_id = b.id AND answer.question_key = ?
    AND answer.private_at_collection = 0
    AND answer.question_kind IN ('single_choice', 'dropdown')
    AND json_type(answer.value_json) = 'text'
    AND EXISTS (
      SELECT 1 FROM event_questions question
      WHERE question.event_type_id = b.event_type_id
        AND COALESCE(question.public_key, 'q_' || question.id) = answer.question_key
        AND question.private = 0 AND question.kind IN ('single_choice', 'dropdown')
    ))`;

export function bookingChoiceProjection(question?: string) {
  return question ? { column: `, ${bookingChoiceSql} AS choiceAnswer`, bindings: [question] } : { column: "", bindings: [] };
}
