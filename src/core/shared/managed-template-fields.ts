export const managedTemplateFields = ["title", "duration", "questions", "location", "workflows", "payment"] as const;
export type ManagedTemplateField = typeof managedTemplateFields[number];
export const managedTemplateLabels: Record<ManagedTemplateField, string> = {
  title: "Name",
  duration: "Duration",
  questions: "Questions",
  location: "Location options",
  workflows: "Email workflows",
  payment: "Price and payment",
};
export type ManagedEvent = { sourceId: string; hostName: string | null; lockedFields: ManagedTemplateField[] };
