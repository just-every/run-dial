import { currencyCode, currencyName, formatMoney, isCurrency } from "../../../shared/currency";
import type { CurrencyPreview, KeptAmount, RepricedAmount } from "../currency-change";

const newAmounts: Record<RepricedAmount["kind"], string> = { price: "Price", deposit: "Deposit", late_cancel_fee: "Late-cancellation fee", no_show_fee: "No-show fee", package: "Package", membership: "Membership", gift: "Gift certificate" };
const keptAmounts: Record<KeptAmount["kind"], string> = { checkout: "Payment being made", approval: "Request waiting for your answer", balance: "Balance still to pay", invoice: "Open invoice", refund: "Refund on its way", saved_card_fee: "Fee agreed on a saved card", gift: "Gift certificate", coupon: "Coupon", membership: "Membership" };

/** What a change of currency touches: what is asked for in the new currency from now on, what stays as it was agreed,
 * what has to be settled first and what is offered for US dollars only. */
export function CurrencyPreviewLists({ preview, timezone }: { preview: CurrencyPreview; timezone: string }) {
  const { from, to, reprices, keeps, blocks, notes } = preview;
  const amount = (cents: number, currency: string) => isCurrency(currency) ? formatMoney(cents, currency) : "";
  const day = (startAt: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: timezone }).format(new Date(startAt));
  return <div className="grid gap-4 text-sm leading-6 text-ink">
    {blocks.length ? <div><h4 className="font-bold">First settle this</h4><ul className="mt-1 list-disc pl-5">{blocks.map(block => <li key={block}>{block}</li>)}</ul></div> : null}
    <div><h4 className="font-bold">Asked for in {currencyName(to)} from now on</h4>
      {reprices.length ? <><p className="text-soft">Each keeps its number. Dial does not convert, so check them afterwards.</p>
        <ul className="mt-1 divide-y divide-line-soft">{reprices.map((entry, index) => <li key={index} className="flex flex-wrap justify-between gap-x-4 py-2"><span className="min-w-0 break-words">{entry.eventTitle}: {newAmounts[entry.kind]}{entry.detail ? `, ${entry.detail}` : ""}</span><span>{amount(entry.amountCents, from)} becomes {amount(entry.amountCents, to)}</span></li>)}</ul></>
        : <p className="text-soft">You have no prices yet. The ones you set will be in {currencyCode(to)}.</p>}
    </div>
    <div><h4 className="font-bold">Stays as it was agreed</h4>
      {keeps.length ? <ul className="mt-1 divide-y divide-line-soft">{keeps.map((entry, index) => <li key={index} className="flex flex-wrap justify-between gap-x-4 py-2"><span className="min-w-0 break-words">{keptAmounts[entry.kind]}: {entry.name}{entry.startAt ? `, ${day(entry.startAt)}` : ""}</span><span>{amount(entry.amountCents, entry.currency)}</span></li>)}</ul>
        : <p className="text-soft">No payment is open.</p>}
      <p className="text-soft">Payments already made, their receipts and their refunds stay in the currency they were paid in. Reports never add two currencies together.</p>
    </div>
    {notes.length ? <div><h4 className="font-bold">With {currencyCode(to)}</h4><ul className="mt-1 list-disc pl-5">{notes.map(note => <li key={note}>{note}</li>)}</ul></div> : null}
  </div>;
}
