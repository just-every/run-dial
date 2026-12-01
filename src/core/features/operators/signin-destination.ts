import { safeReturnTo } from "../../../../modules/operator-auth/policy.mjs";

/** Dial sign-in resumes only within the operator workspace or setup. */
export function signinDestination(value: unknown): string | undefined {
  const destination = safeReturnTo(value, "/");
  const path = new URL(destination, "https://dial.invalid").pathname;
  return /^\/(app|setup)(\/|$)/.test(path) ? destination : undefined;
}
