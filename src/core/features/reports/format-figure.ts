import { formatUsd } from "../../shared/event-price";
import type { ReportFigure } from "./catalog";

export function formatFigure(figure: ReportFigure) {
  if (figure.value === null) return "No data";
  if (figure.unit === "percent") return `${figure.value}%`;
  if (figure.unit === "hours") return `${figure.value} hours`;
  if (figure.unit === "usd_cents") return formatUsd(figure.value);
  return figure.value.toLocaleString();
}
