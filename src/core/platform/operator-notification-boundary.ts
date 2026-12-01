import { getPath } from "hono/utils/url";
import { ProviderFailure, type ProviderFailureCode } from "./calendar/types";

// The namespace already coordinates bookings. This distinct singleton orders
// operator access changes against invocation of operator notification providers.
export const operatorNotificationBoundary = "operator-notifications";

export function isOperatorNotificationMutation(request: Request) {
  if (request.method !== "POST") return false;
  // Match the same decoded path as Hono before handing the request to it.
  const path = getPath(request);
  return path === "/api/app/operators"
    || /^\/api\/app\/operators\/[^/]+\/remove$/.test(path)
    || /^\/api\/app\/reports\/schedules\/[^/]+\/disable$/.test(path);
}

export type OperatorNotificationCommand = <T>(operation: "send", input: unknown) => Promise<T>;

/** Bind the real coordinator at Worker composition; portable services never import ambient Worker globals. */
export function operatorNotificationCommand(namespace: DurableObjectNamespace | undefined): OperatorNotificationCommand {
 return async <T>(operation: "send", input: unknown): Promise<T> => {
  if (!namespace) throw new Error("Missing Worker binding: BOOKING_COORDINATOR");
  const response = await namespace.get(namespace.idFromName(operatorNotificationBoundary)).fetch(new Request(
    `http://coordinator.internal/__operator-notifications/${operation}`,
    { method: "POST", body: JSON.stringify(input) },
  ));
  const result = await response.json<{ value?: T; error?: { code: ProviderFailureCode; retryable: boolean; retryAfterSeconds?: number } }>();
  if (!response.ok || result.error) throw new ProviderFailure(result.error?.code ?? "operator_notification_coordination_failed", result.error?.retryable ?? false, result.error?.retryAfterSeconds);
  return result.value as T;
 };
}
