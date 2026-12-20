import { offerScope } from "./browser-extension";
export const opportunityScope = "opportunities:link";
export const outcomeScope = "opportunities:read";
export const opportunityAccess = (scope: string) => scope === opportunityScope || scope === outcomeScope;
export const opportunityReference = /^[A-Za-z0-9_\x2d]{1,128}$/;
export const credentialScopes = [offerScope, opportunityScope, outcomeScope, "bookings:read", "bookings:write", "event-types:manage", "routing:manage", "reports:read", "webhooks:manage", "workflows:manage"] as const;
export type CredentialScope = typeof credentialScopes[number];
