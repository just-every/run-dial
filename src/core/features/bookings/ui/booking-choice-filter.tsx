import { Select } from "../../../app/ui/primitives";
import type { EventTypeRecord } from "../../event-types";
import { isReportingChoice } from "../reporting-choice";
import type { BookingFilters } from "./booking-filters";

export function BookingChoiceFilter({ eventType, filters, onChange, className }: {
  eventType?: EventTypeRecord;
  filters: BookingFilters;
  onChange: (change: Partial<BookingFilters>) => void;
  className: string;
}) {
  const questions = eventType?.questions.filter(question => question.key && isReportingChoice(question)) ?? [];
  const selected = questions.find(question => question.key === filters.choiceQuestion);
  if (!questions.length && !filters.choiceQuestion) return null;

  return <>
    <label className={className}>Booking question
      <Select value={filters.choiceQuestion ?? ""} onChange={event => onChange({ choiceQuestion: event.currentTarget.value || undefined, choiceValue: undefined })}>
        <option value="">None</option>
        {filters.choiceQuestion && !selected ? <option value={filters.choiceQuestion}>Question unavailable</option> : null}
        {questions.map(question => <option key={question.key} value={question.key}>{question.label}</option>)}
      </Select>
    </label>
    {selected ? <label className={className}>Answer
      <Select value={filters.choiceValue ?? ""} onChange={event => onChange({ choiceValue: event.currentTarget.value || undefined })}>
        <option value="">Any answer</option>
        {filters.choiceValue && !selected.options.some(option => option.value === filters.choiceValue)
          ? <option value={filters.choiceValue}>{filters.choiceValue}</option> : null}
        {selected.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </Select>
    </label> : null}
  </>;
}
