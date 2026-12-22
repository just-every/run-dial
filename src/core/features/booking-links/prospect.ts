import { createOpaqueToken, deriveOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { transferredEvent } from "../../shared/people-sql";
import { stableJson } from "../../shared/stable-json";
import type { EventTypeRecord } from "../event-types";
import type { ProfileRecord } from "../host-profile";
// @ts-expect-error Maintained native HMAC and constant-time comparison.
import { hashToken as hmac, constantEqual } from "../../../../modules/operator-auth/crypto.mjs";

export type Prospect = { name: string; email: string };
export type Recipient = { address: string; identity: string; domain: string };
export type OfferPrincipal = { agent: string; sponsor: string; client: string | null; consent: string; specialist: string | null };
export type OfferHost = Pick<ProfileRecord, "id" | "updatedAt" | "timezone">;
export type OfferGuard = { sql: string; params: (string | number | null)[] };
export type OfferAuthority = {
  recipient: Recipient; principal: OfferPrincipal; creationKey: string;
  host: OfferHost; revision: string; admission: OfferGuard;
};

export const addressTag = (secret: string, email: string): Promise<string> =>
  hmac(secret, "dial-offer-address", email.trim().toLowerCase());
export const domainTag = (secret: string, domain: string): Promise<string> =>
  hmac(secret, "dial-offer-domain", domain.toLowerCase());

export async function bindRecipient(secret: string, prospect: Prospect): Promise<Recipient> {
  const email = prospect.email.trim().toLowerCase();
  const identity = await hmac(secret, "dial-offer-recipient", JSON.stringify([email, prospect.name.trim()]));
  return { address: await addressTag(secret, email), identity, domain: await domainTag(secret, email.split("@")[1] ?? "") };
}

export const offerRevision = (event: EventTypeRecord, host: OfferHost) =>
  hashToken(stableJson([event, host.id, host.updatedAt, host.timezone]), "dial-offer-revision");

export const principalTag = (secret: string, principal: OfferPrincipal): Promise<string> =>
  hmac(secret, "dial-offer-principal", stableJson(principal));
export const creationTag = (secret: string, agent: string, key: string): Promise<string> =>
  hmac(secret, "dial-offer-operation", JSON.stringify([agent, key]));

// A versioned verifier in the existing, non-exported capability store. Legacy
// Workers match only bare hashes, so rollback cannot turn this into an open link.
// The token is derived only for the originating grant, never saved in a receipt.
export function offerToken(secret: string, id: string, grant: string, salt: string) {
  return deriveOpaqueToken(salt, secret, `dial-offer-v1:${id}:${grant}`);
}

export async function offerVerifier(secret: string, id: string, authority: OfferAuthority) {
  const grant = await principalTag(secret, authority.principal);
  const salt = createOpaqueToken();
  const token = await offerToken(secret, id, grant, salt);
  const { address, identity, domain } = authority.recipient;
  const verifier = ["offer1", await hashToken(token, secret), address, identity, domain, grant, authority.revision, salt].join(".");
  return { verifier, token };
}

export function parseVerifier(value: string | null) {
  if (!value?.startsWith("offer1.")) return;
  const [, tokenHash, address, identity, domain, grant, revision, salt] = value.split(".");
  if (!/^offer1\.[\w-]{43}(?:\.[a-f0-9]{64}){4}(?:\.[\w-]{43}){2}$/.test(value)) throw new Error("invalid_offer_verifier");
  return { tokenHash, address, identity, domain, grant, revision, salt };
}

export async function matchesRecipient(secret: string, verifier: string, prospect: Prospect) {
  const bound = parseVerifier(verifier);
  return !bound || Boolean(constantEqual(bound.identity, (await bindRecipient(secret, prospect)).identity));
}

// Only immediate, free confirmations can consume the link in the nonce
// transaction. A pending host decision or payment must use its own native flow.
export const offerableEvent = `e.status='published' AND e.request_only=0 AND e.approval_required=0
  AND NOT ${transferredEvent("e.id")}
  AND NOT EXISTS (SELECT 1 FROM event_type_prices p WHERE p.event_type_id=e.id)
  AND NOT EXISTS (SELECT 1 FROM event_type_payment_terms p WHERE p.event_type_id=e.id
    AND (p.deposit_kind<>'none' OR p.late_cancel_fee_cents>0 OR p.no_show_fee_cents>0))`;

// Inspect the address field only. No alias or capability is put in the journal.
export const recipientLinks = `SELECT link_id AS id FROM booking_link_tokens WHERE token_hash GLOB 'offer1.*'
  AND substr(token_hash,length('offer1.')+43+2,64) IN (SELECT value FROM json_each(?)) ORDER BY link_id`;
