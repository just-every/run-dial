import { offerScope } from "./browser-extension";
export const credentialScopes = [offerScope, "bookings:read", "bookings:write", "event-types:manage", "routing:manage", "reports:read", "webhooks:manage", "workflows:manage"] as const;
export type CredentialScope = typeof credentialScopes[number];
