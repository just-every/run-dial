/** A visit keeps one reference across occurrences, desk notes and changes in how it is paid. */
export const visitReference = (id: string) => `dial-visit-${id}`;

export const deskMethods = ["cash", "card_reader", "bank_transfer", "other"] as const;
export type DeskMethod = typeof deskMethods[number];
/** Money somebody wrote down as paid at the desk for one visit. Dial moved none of it and cannot prove it. */
export type DeskMoney = {
  id: string; amountCents: number; currency: string; paidOn: string; method: DeskMethod;
  /** The owner it was written down for, and the change that did it, as the booking's history names one. */
  operatorId: string; recordedBy: string; recordedAt: string; takenBackAt: string | null; takenBackBy: string | null;
};
const methodWords: Record<DeskMethod, string> = { cash: "cash", card_reader: "card reader at the desk", bank_transfer: "bank transfer", other: "another way" };
export const deskAmount = ({ amountCents, currency }: Pick<DeskMoney, "amountCents" | "currency">) => `${(amountCents / 100).toFixed(2)} ${currency}`;
export const deskWords = (entry: Pick<DeskMoney, "amountCents" | "currency" | "paidOn" | "method">) =>
  `${deskAmount(entry)}, ${methodWords[entry.method]}, ${entry.paidOn}`;
