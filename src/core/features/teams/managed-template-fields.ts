export const managedTemplateFields = ["title", "duration"] as const;
export type ManagedTemplateField = typeof managedTemplateFields[number];
export const managedTemplateLabels: Record<ManagedTemplateField, string> = {
  title: "Name",
  duration: "Duration",
};
export type ManagedEvent = { sourceId: string; lockedFields: ManagedTemplateField[] };
