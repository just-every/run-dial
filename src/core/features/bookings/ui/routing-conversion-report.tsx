import { Card } from "../../../app/ui/primitives";
import type { RoutingConversionRow } from "../../reports/client";

export function RoutingConversionReport({ rows }: { rows: RoutingConversionRow[] }) {
  return <Card className="grid min-w-0 gap-3 p-4 sm:p-5">
    <h2 id="routing-conversion-title" className="text-lg font-semibold text-ink">Routing conversion</h2>
    <p className="text-sm leading-6 text-soft">Counts use the submission date. A tracked qualified submission counts as abandoned until its booking is confirmed. Tracking covers qualified submissions through public routing.</p>
    {rows.length === 0 ? <p className="text-sm text-soft">No routing outcomes in this period.</p> :
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users need to scroll the table at narrow widths.
      <div className="overflow-x-auto" role="region" aria-labelledby="routing-conversion-title" tabIndex={0}>
        <table aria-labelledby="routing-conversion-title" className="w-full text-left text-sm text-ink">
          <thead>
            <tr className="border-b">
              {["Form", "Route", "Source", "Booked", "Disqualified", "Abandoned"].map(label =>
                <th key={label} scope="col" className="px-2 py-2 font-semibold">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => <tr key={JSON.stringify([row.formId, row.route, row.source])} className="border-b last:border-b-0">
              <th scope="row" className="px-2 py-2 font-semibold [overflow-wrap:anywhere]">{row.formTitle}</th>
              <td className="px-2 py-2 [overflow-wrap:anywhere]">{row.route ?? "Default outcome"}</td>
              <td className="px-2 py-2 [overflow-wrap:anywhere]">{row.source ?? "Unattributed"}</td>
              <td className="px-2 py-2 tabular-nums">{row.booked.toLocaleString()}</td>
              <td className="px-2 py-2 tabular-nums">{row.disqualified.toLocaleString()}</td>
              <td className="px-2 py-2 tabular-nums">{row.abandoned.toLocaleString()}</td>
            </tr>)}
          </tbody>
        </table>
      </div>}
  </Card>;
}
