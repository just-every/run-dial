export const fairnessDays = [7, 30, 90] as const;
export type FairnessDays = typeof fairnessDays[number];

export const fairnessDocumentPath = "/app/round-robin";
export const isFairnessDocument = (path: string) => path === fairnessDocumentPath || path === fairnessDocumentPath + "/";

/** The sign-in form only forwards this report's same-origin destination. */
export function fairnessSignInTarget(value: unknown) {
  if (typeof value !== "string" || value.length > 2048 || !isFairnessDocument(value.split("?", 1)[0])) return undefined;
  return value;
}

export const fairnessDefinition = "Counts recorded assignments by booking creation time, including bookings later cancelled or rescheduled. The current weights determine each host’s share of those assignments. A positive shortfall means the host received fewer assignments than their target.";
