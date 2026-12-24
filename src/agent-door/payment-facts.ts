import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { AppServices } from "../core/app/services";
import { currencyCode, type Currency } from "../core/shared/currency";
import type { BookingMoney } from "../core/features/payments/money-service";
import { AccountingFailure } from "../core/features/payments/accounting-types";
import { NoticeFailure } from "../core/features/workspace-notices/types";
import { receiptOperators } from "../core/features/payments/receipts";
import { noAddress } from "../core/shared/no-address";
import { required, type ClassAndFacts } from "./native-tool";

export const financial = (records: number): ClassAndFacts => ({ class: "sensitive", facts: { measure: records, kind: "financial" } });

/** Approval pages print value directly, so display the same amount in whole units of its own currency. */
export const approvalAmount = (amountCents: number, currency: Currency) => ({ value: amountCents / 100, currency: currencyCode(currency) });
/** The same amount in words, for the lines an approver reads. */
export const amountWords = (amountCents: number, currency: Currency) => `${amountCents / 100} ${currencyCode(currency)}`;
/** The company policy compares a limit only with money of the same currency. */
export const limitWords = (currency: Currency) => `Dial takes payment in ${currencyCode(currency)}. A money limit in the company policy counts only for the currency it names and is never converted, so when it names another currency, do not compare the amounts: ask a person. No tool here moves a client's money: the client pays at Stripe, and the owner makes refunds and charges fees in Dial.`;

export async function paymentBooking(services: AppServices, id: string) {
  return required(await services.bookings.getForOperator(id));
}

/** Capabilities and provider credentials never leave the native payment boundary. */
export function moneyView(money: BookingMoney | undefined) {
  if (!money) return null;
  const payment = money.payment;
  const consent = money.consent;
  return {
    ledger: money.ledger,
    terms: money.snapshot ?? null,
    reconciliation: money.reconciliation,
    payment: payment ? {
      amountCents: payment.amountCents, currency: payment.currency, reference: payment.paymentIntentId,
      paidAt: payment.paidAt, kind: payment.kind, taxCents: payment.taxCents, taxSummary: payment.taxSummary,
    } : null,
    consent: consent ? {
      consentTextVersion: consent.consentTextVersion, acceptedAt: consent.acceptedAt,
      freeWindowHours: consent.freeWindowHours, lateCancelFeeCents: consent.lateCancelFeeCents,
      noShowFeeCents: consent.noShowFeeCents, hasSavedCard: Boolean(consent.paymentMethodId),
    } : null,
    movements: money.movements.map(movement => ({
      id: movement.id, kind: movement.kind, amountCents: movement.amountCents, currency: movement.currency, taxCents: movement.taxCents,
      taxSummary: movement.taxSummary, status: movement.status, actorType: movement.actorType,
      actorId: movement.actorId, reason: movement.reason, reference: movement.processorRef,
      failureCode: movement.failureCode, invoiceId: movement.invoiceId, invoiceNumber: movement.invoiceNumber,
      createdAt: movement.createdAt, updatedAt: movement.updatedAt,
    })),
  };
}

/** Include native booking and money changes; booking.updatedAt alone misses refunds. */
export async function moneyRevision(services: AppServices, id: string) {
  const booking = await paymentBooking(services, id);
  return JSON.stringify([booking.updatedAt, booking.attendance, moneyView(booking.money)]);
}

export async function feeRecipients(services: AppServices, db: D1Database, id: string) {
  const booking = await paymentBooking(services, id);
  return [...new Set([...noAddress(booking.inviteeEmail) ? [] : [booking.inviteeEmail], ...(await receiptOperators(db)).map(operator => operator.email)])];
}

export async function paymentCommand<T>(command: () => Promise<T>): Promise<T> {
  try { return await command(); }
  catch (error) {
    if (error instanceof AccountingFailure) throw new ToolRefusal(error.code, "Dial could not confirm the accounting operation.", {
      next: "Check dial.accounting.status and dial.accounting.reconciliation before attempting another export.",
    });
    if (error instanceof NoticeFailure) throw new ToolRefusal(error.code, "Dial could not confirm the workspace notice operation.", {
      next: "Check the destination with dial.notices.status and have an operator review its connection in Dial.",
    });
    throw error;
  }
}
