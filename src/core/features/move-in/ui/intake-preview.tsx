import type { intakeReview } from '../intake-review';

export function IntakePreview({ appointments, zone }: { appointments: ReturnType<typeof intakeReview>; zone: string }) {
  if (!appointments.length) return null;
  const format = new Intl.DateTimeFormat('en', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' });
  return <details className="min-w-0 rounded-2xl bg-row px-4 py-3 text-sm">
    <summary className="font-semibold">Preview intake answers</summary>
    <ul className="mt-3 space-y-4 break-words">
      {appointments.map(appointment => <li key={appointment.sourceId}>
        <p className="font-semibold">{appointment.name} · {format.format(new Date(appointment.startAt))}</p>
        <dl className="mt-2 space-y-2">{appointment.answers.map(({ question, answer }) => <div key={question}>
          <dt>{question}</dt>
          <dd className="whitespace-pre-wrap">{answer}</dd>
        </div>)}</dl>
      </li>)}
    </ul>
  </details>;
}
