import { errorMessage } from "../../../api/client";
import type { SameName } from "../desk-client";

/** Why the desk's booking was refused, and what it can decide: which of the clients with this name is meant, or that the
 * visit stands beside another one on purpose. */
export async function createRefusal(response: { json(): Promise<unknown> }) {
  const body: unknown = await response.json().catch(() => undefined);
  const error = (body as { error?: { details?: unknown; sameName?: SameName[] } } | undefined)?.error;
  const reasons = Array.isArray(error?.details) ? error.details : [];
  return { message: await errorMessage({ json: async () => body }), sameName: error?.sameName,
    taken: reasons.includes("dial_booking") && reasons.every(reason => ["dial_booking", "buffer", "calendar_busy"].includes(String(reason))) };
}
