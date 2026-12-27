export type CreditKind = "package" | "membership" | "gift" | "coupon";
export const creditLabel = (kind: CreditKind) => ({ package: "Package", membership: "Membership", gift: "Gift certificate", coupon: "Coupon" })[kind];

/** What a cancellation did to the credit that paid for the visit. The page and the letter say it in the same words. */
export const creditOutcome = (kind: CreditKind, returned: boolean, whose = "your") =>
  `What this visit used of ${whose} ${creditLabel(kind).toLowerCase()} ${returned ? "went back to it" : "did not go back to it"}.`;
