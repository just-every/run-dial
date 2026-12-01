import type { EventQuestionInput } from "../event-types";

export const bookingQuestionKey = /^q_[A-Za-z0-9_-]{10,80}$/u;

export function isReportableBookingQuestion(
  question: EventQuestionInput,
): question is EventQuestionInput & { key: string } {
  return !!question.key && !question.private && (question.kind === "single_choice" || question.kind === "dropdown");
}
