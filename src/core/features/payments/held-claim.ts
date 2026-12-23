import type { BookingClaim } from "../bookings";
import type { PaymentHold } from "./repository";

/** The pending booking a hold carries. Its money is in the hold's own currency, also when Dial wrote the claim before a
 * claim named one. */
export function heldClaim(hold: Pick<PaymentHold, "claimJson" | "currency">, json = hold.claimJson): BookingClaim | undefined {
  if (!json) return undefined;
  const claim = JSON.parse(json) as BookingClaim;
  return claim.money ? { ...claim, money: { ...claim.money, snapshot: { ...claim.money.snapshot, currency: hold.currency } } } : claim;
}
