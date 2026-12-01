/** The bookings list that shows exactly what a tile, or one of its rows, counts. */
export function drillSearch(input: { tile: string; bucket?: string; fromDate: string; throughDate: string; eventTypeId: string | null }) {
  return { report: input.tile, periodFrom: input.fromDate, periodThrough: input.throughDate, ...(input.eventTypeId ? { eventTypeId: input.eventTypeId } : {}), ...(input.bucket ? { bucket: input.bucket } : {}) };
}
