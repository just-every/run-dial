import { datePlus } from "../availability";
import type { ReportCadence } from "./schedule-types";

/** Weekly periods begin Monday. Monthly periods begin on the first. */
export function nextReportBoundary(cadence: ReportCadence, date: string) {
  if (cadence === "weekly") {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    return datePlus(date, 7 - ((weekday + 6) % 7));
  }
  const nextMonth = datePlus(`${date.slice(0, 7)}-01`, 32);
  return `${nextMonth.slice(0, 7)}-01`;
}

export function previousReportPeriod(cadence: ReportCadence, boundary: string) {
  const throughDate = datePlus(boundary, -1);
  const fromDate = cadence === "weekly" ? datePlus(boundary, -7) : `${throughDate.slice(0, 7)}-01`;
  return { fromDate, throughDate };
}
