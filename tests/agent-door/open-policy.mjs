import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";

/** Everything runs, and a rule of the company's own names mail to customers, so nothing waits for the owner's first yes.
 * `autonomousPolicy()` alone is the bare `*` rule: first-yes.test.mjs shows what waits under it. */
export const openPolicy = () => ({ ...autonomousPolicy(), rules: [...autonomousPolicy().rules, { id: "customer-mail", class: "external", do: "autonomous" }] });
