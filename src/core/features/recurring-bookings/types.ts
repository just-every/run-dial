export type SeriesTime = { startAt: string; endAt: string };
export type WeeklyOccurrence = { proposed: SeriesTime; available: boolean; alternatives: SeriesTime[] };
export type SeriesMember = SeriesTime & { position: number; state: "confirmed" | "rescheduled" | "cancelled"; cancellationAllowed: boolean };
export type SeriesCancellationScope = "one" | "following";
