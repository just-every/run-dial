import type { ReportFigure } from "../../reports/client";
import { formatMoney, isCurrency } from "../../../shared/currency";

/** The label a figure shows: whole bookings, one-decimal percentages and hours, money in its own currency. */
export function formatFigure(figure: ReportFigure) {
  if (figure.value === null) return "No data";
  if (figure.unit === "percent") return `${figure.value}%`;
  if (figure.unit === "hours") return `${figure.value} hours`;
  const currency = figure.unit.replace(/_cents$/u, "");
  if (isCurrency(currency)) return formatMoney(figure.value, currency);
  return figure.value.toLocaleString();
}

/** The bookings list that shows exactly what a tile, or one of its rows, counts. */
export function drillSearch(input: { tile: string; bucket?: string; fromDate: string; throughDate: string; eventTypeId: string | null }) {
  return { report: input.tile, periodFrom: input.fromDate, periodThrough: input.throughDate, ...(input.eventTypeId ? { eventTypeId: input.eventTypeId } : {}), ...(input.bucket ? { bucket: input.bucket } : {}) };
}
