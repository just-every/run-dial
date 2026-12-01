import type { SchedulingReport } from "./catalog";
import { formatFigure } from "./format-figure";
import type { ReportCadence } from "./schedule-types";

export function scheduledReportMail(appUrl: string, cadence: ReportCadence, eventTitle: string, report: SchedulingReport) {
  const { fromDate, throughDate, timezone } = report.period;
  const subject = `${cadence === "weekly" ? "Weekly" : "Monthly"} scheduling report`;
  const link = new URL("/app/bookings", appUrl);
  link.search = new URLSearchParams({ view: "report", from: fromDate, to: throughDate }).toString();
  if (report.eventTypeId) link.searchParams.set("eventTypeId", report.eventTypeId);
  // Keep free-form data such as cancellation reasons and tracked-link values in the signed-in report.
  const totals = report.tiles.flatMap(tile => [
    `${tile.title}: ${tile.count.toLocaleString()}`,
    ...tile.figures.map(figure => `  ${figure.label}: ${formatFigure(figure)}`),
    ...(tile.imported ? [`  Imported: ${tile.imported.toLocaleString()}`] : []),
  ]);
  return { subject, text: [
    subject, `${fromDate} through ${throughDate} (${timezone})`, `Event type: ${eventTitle}`, "",
    ...totals, "", `Open the scheduling report (workspace owners): ${link.href}`,
  ].join("\n") };
}
