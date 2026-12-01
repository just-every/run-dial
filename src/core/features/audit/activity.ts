export const activityPath = "/api/app/audit/activity";
export const activityCsvPath = "/api/app/audit/activity.csv";
export const activitySettingsPath = "/app/settings";

export const activityLabels = {
  signed_in: "Signed in",
  event_published: "Published an event type",
  requests_opened: "Opened an event type for requests",
  workflow_created: "Created a workflow",
  workflow_updated: "Updated a workflow",
  workflow_removed: "Removed a workflow",
  erased: "Erased personal data",
} as const;

export type ActivityAction = keyof typeof activityLabels;
export type ActivityActor = { type: "operator" | "api_credential" | "agent"; id: string };
export type ActivityEntry = {
  id: string;
  actorType: string;
  actorId: string | null;
  actorLabel: string | null;
  happenedAt: string;
  action: ActivityAction;
  subjectKind: "workspace" | "event_type" | "workflow" | "booking" | "availability_request";
  subjectId: string | null;
};

export function canReadActivity(role: string | undefined) {
  return role === "owner" || role === "admin";
}

export function isActivitySettings(path: string) {
  return path === activitySettingsPath || path === activitySettingsPath + "/";
}
