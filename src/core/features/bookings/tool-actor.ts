/** A connected tool acting on a booking with its API credential (API-003). Only the public API supplies one. */
export type BookingTool = { id: string; name: string };

const prefix = "api:";

/** The history keeps the credential's ID and its name at that time as a system actor, never as the invitee. */
export const toolActorId = (tool: BookingTool) => `${prefix}${tool.id}:${tool.name}`;

export function toolActorName(actorId: string | null) {
  return actorId?.startsWith(prefix) ? actorId.slice(actorId.indexOf(":", prefix.length) + 1) : undefined;
}
