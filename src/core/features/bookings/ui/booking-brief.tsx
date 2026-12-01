import { Link } from "@tanstack/react-router";
import type { PreMeetingBrief } from "../pre-meeting-brief";
import { startTime } from "./operator-time";

const linkClass = "font-semibold text-ink underline underline-offset-4";

export function BookingBrief({ brief, timezone }: { brief: PreMeetingBrief; timezone: string }) {
  return <section className="mt-6 grid gap-3 border-b border-line-soft pb-5" aria-labelledby="pre-meeting-brief">
    <h2 id="pre-meeting-brief" className="font-bold text-ink">Pre-meeting brief</h2>
    {brief.intakeUnavailable && <p className="text-sm text-soft">
      {brief.intakeUnavailable.reason === "imported" ? "Dial can’t check imported answers against the current questions." : "The event type is no longer available to check intake."}
    </p>}
    {brief.answers.length > 0 && <div>
      <h3 className="text-sm font-semibold">Intake answers</h3>
      <ul className="mt-1 grid gap-1 text-sm text-soft">{brief.answers.map(answer =>
        <li className="break-words" key={answer.key}><a className={linkClass} href={answer.source}>{answer.label}</a> · {Array.isArray(answer.value) ? answer.value.join(", ") : answer.value}</li>)}</ul>
    </div>}
    {brief.missingAnswers.length > 0 && <div>
      <h3 className="text-sm font-semibold">Missing intake answers</h3>
      <ul className="mt-1 grid gap-1 text-sm text-soft">{brief.missingAnswers.map(answer =>
        <li className="break-words" key={answer.key}><Link className={linkClass} to={answer.source}>{answer.label}</Link> · {answer.required ? "Required" : "Optional"}</li>)}</ul>
    </div>}
    <div>
      <h3 className="text-sm font-semibold">Previous Dial appointments</h3>
      {brief.previousAppointments?.length ? <ul className="mt-1 grid gap-1 text-sm text-soft">{brief.previousAppointments.map(appointment =>
        <li className="break-words" key={appointment.source}>
          <Link className={linkClass} to={appointment.source}>{appointment.title}</Link> · <time dateTime={appointment.startAt}>{startTime(appointment.startAt, timezone)}</time> · {appointment.state} · {appointment.attendance === "attended" ? "Attended" : appointment.attendance === "no_show" ? "No-show" : "Attendance unmarked"}
        </li>)}</ul> : <p className="mt-1 text-sm text-muted">No previous appointments for this invitee.</p>}
    </div>
  </section>;
}
