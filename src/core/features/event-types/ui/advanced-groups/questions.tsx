import { useState } from "react";
import type { EventQuestionInput } from "../../repository";
import { QuestionsEditor } from "../questions-editor";
import { SaveFailed } from "../../../../app/ui/autosave/saved-state";
import type { EventDetailsSave } from "../event-page-context";
export function Questions({ details }: { details: EventDetailsSave }) {
  const [activeQuestion, setActiveQuestion] = useState<number>();
  function update(questions: EventQuestionInput[], choice: boolean) {
    setActiveQuestion(questions.findIndex((question, index) => JSON.stringify(question) !== JSON.stringify(details.values.questions[index])));
    const redirect = details.values.postBookingRedirect;
    if (redirect) details.type("postBookingRedirect", { ...redirect, fields: redirect.fields.filter(field => !field.startsWith("answer.") || questions.some(question => question.key === field.slice(7) && !question.private)) });
    if (choice) details.choose("questions", questions); else details.type("questions", questions);
  }
  const problem = details.validation("questions");
  const blank = details.values.questions.findIndex(question => !question.label.trim());
  const labelProblem = problem && blank >= 0 ? { index: blank, message: problem } : undefined;
  return <div onBlur={entry => { details.leave(entry.currentTarget.contains(entry.relatedTarget) ? undefined : "questions"); }} className="grid gap-3">
    <QuestionsEditor compact labelProblem={labelProblem} onLeave={() => details.leave("questions")} savedState={details.state("questions")} activeQuestion={activeQuestion} questions={details.values.questions} onChange={questions => update(questions, false)} onChoose={questions => update(questions, true)} />
    {!labelProblem && <SaveFailed id="questions-save-failed" state={details.state("questions")} problem={problem} what="the questions" onRetry={details.retry} />}
  </div>;
}
