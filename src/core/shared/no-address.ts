import { z } from "zod";
import { createId } from "./ids";

/** A client who gave no email address is kept under a reference of their own, where the address would stand.
 * It has no "@", so it can never be read as an address or written to, and no two people share one, whatever their names. */
const prefix = "no-email:";
const reference = /^no-email:[0-9a-z]{26}$/u;

export const newNoAddress = () => `${prefix}${createId().toLowerCase()}`;
export const noAddress = (email: string) => email.startsWith(prefix);
export const isNoAddressReference = (value: string) => reference.test(value);
/** The address Dial may write to, or none. */
export const addressOf = (email: string) => noAddress(email) ? null : email;
/** What a person reads where an address would stand. */
export const shownAddress = (email: string) => noAddress(email) ? "no email address" : email;
/** A client as a host's mail names them. */
export const nameAndAddress = (name: string, email: string) => noAddress(email) ? `${name} (no email address, so Dial tells them nothing)` : `${name} <${email}>`;

/** Two people with one name are told apart by their number. */
export const nameAndPhone = (name: string, phone: string | null) => phone ? `${name}, ${phone}` : name;

/** For SQL that must tell the two apart. The column holds the folded address. */
export const noAddressSql = (column: string) => `substr(${column},1,${prefix.length})='${prefix}'`;

/** How a call names a client: by email address, or by the reference Dial gave a client without one. */
export const clientKey = z.union([z.string().trim().email().max(320), z.string().trim().toLowerCase().regex(reference)],
  { error: "Use the client's email address, or the reference that starts with no-email: for a client without one." });

/** Said wherever such a client is booked, moved or cancelled, so that somebody tells them. */
export const hearsNothing = "This client has no email address. They hear nothing from Dial: no confirmation, no reminder and no notice of a change. Somebody has to tell them.";
