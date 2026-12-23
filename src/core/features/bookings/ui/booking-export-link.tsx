import { Icon } from "../../../shared/drawing/icons";
import { bookingListQuery, type BookingFilters } from "./booking-filters";

/** The bookings the list selects, on every page of it, as one CSV file. */
export function BookingExportLink({ filters, count }: { filters: BookingFilters; count: number }): React.JSX.Element {
  return <a href={`/api/app/reports/bookings.csv?${new URLSearchParams(bookingListQuery(filters))}`} download="bookings.csv" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-soft underline underline-offset-4 hover:text-ink">
    <Icon name="download" className="line-icon size-5" />{count === 1 ? "Download this booking as CSV" : `Download these ${count.toLocaleString()} bookings as CSV`}
  </a>;
}
