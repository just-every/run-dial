import { currencyCode, currencyRefusal, isCurrency, minimumCents, minimumText, type Currency } from "../../shared/currency";
import { nowIso } from "../../shared/ids";

/** An amount the owner set for new business. It keeps its number and takes the new currency. */
export type RepricedAmount = { kind: "price" | "deposit" | "late_cancel_fee" | "no_show_fee" | "package" | "membership" | "gift"; eventTitle: string; detail: string | null; amountCents: number };
/** Money agreed with a customer. It stays in its own currency until it is settled. */
export type KeptAmount = { kind: "checkout" | "approval" | "balance" | "invoice" | "refund" | "saved_card_fee" | "gift" | "coupon" | "membership"; bookingId: string | null; name: string; startAt: string | null; amountCents: number; currency: string };
export type CurrencyPreview = { from: Currency; to: Currency; reprices: RepricedAmount[]; keeps: KeptAmount[]; blocks: string[]; notes: string[]; fingerprint: string };

const repriced = `SELECT 'price' AS kind, e.title AS eventTitle, CASE WHEN p.duration_minutes=0 THEN NULL ELSE p.duration_minutes || ' minutes' END AS detail, p.amount_cents AS amountCents FROM event_type_prices p JOIN event_types e ON e.id=p.event_type_id
  UNION ALL SELECT 'deposit', e.title, NULL, t.deposit_value FROM event_type_payment_terms t JOIN event_types e ON e.id=t.event_type_id WHERE t.deposit_kind='fixed'
  UNION ALL SELECT 'late_cancel_fee', e.title, NULL, t.late_cancel_fee_cents FROM event_type_payment_terms t JOIN event_types e ON e.id=t.event_type_id WHERE t.late_cancel_fee_cents>0
  UNION ALL SELECT 'no_show_fee', e.title, NULL, t.no_show_fee_cents FROM event_type_payment_terms t JOIN event_types e ON e.id=t.event_type_id WHERE t.no_show_fee_cents>0
  UNION ALL SELECT p.kind, e.title, p.name, p.amount_cents FROM payment_products p JOIN event_types e ON e.id=p.event_type_id WHERE p.is_coupon=0
  ORDER BY 2, 1, 3, 4`;
const stated = (fee: string) => `COALESCE(json_extract(h.claim_json,'$.money.snapshot.${fee}'),0)`;
// A hold that only saves a card is listed by the fee agreed on it. After a visit its no-show fee can still be charged:
// always once somebody marked the client absent, and for a month while nobody has said.
const kept = `SELECT CASE WHEN a.id IS NOT NULL THEN 'approval' WHEN h.kind='setup' THEN 'saved_card_fee' ELSE 'checkout' END AS kind, NULL AS bookingId, COALESCE(a.event_title, e.title, 'Booking') AS name, h.start_at AS startAt,
    CASE WHEN h.kind='setup' THEN MAX(${stated("lateCancelFeeCents")}, ${stated("noShowFeeCents")}) ELSE h.amount_cents END AS amountCents, h.currency FROM payment_holds h
    LEFT JOIN event_types e ON e.id=h.event_type_id LEFT JOIN booking_approval_requests a ON a.nonce_id=h.nonce_id AND a.state='pending' WHERE h.state IN ('held','processing')
  UNION ALL SELECT 'balance', b.id, b.event_title, o.start_at, t.balance_cents+t.tax_cents-COALESCE((SELECT p.tax_cents FROM booking_payments p WHERE p.booking_id=b.id),0), t.currency FROM booking_payment_terms t JOIN bookings b ON b.id=t.booking_id JOIN booking_occurrences o ON o.id=b.current_occurrence_id
    WHERE t.balance_cents>0 AND b.state<>'cancelled' AND o.start_at>?1 AND NOT EXISTS (SELECT 1 FROM payment_movements m WHERE m.booking_id=b.id AND m.kind='balance' AND m.status='succeeded')
  UNION ALL SELECT CASE m.kind WHEN 'invoice' THEN 'invoice' WHEN 'refund' THEN 'refund' ELSE 'saved_card_fee' END, b.id, b.event_title, o.start_at, m.amount_cents, m.currency FROM payment_movements m JOIN bookings b ON b.id=m.booking_id JOIN booking_occurrences o ON o.id=b.current_occurrence_id WHERE m.status='pending' AND m.kind<>'balance'
  UNION ALL SELECT 'saved_card_fee', b.id, b.event_title, o.start_at, CASE WHEN o.end_at>?1 THEN MAX(t.late_cancel_fee_cents, t.no_show_fee_cents) ELSE t.no_show_fee_cents END, t.currency FROM booking_payment_terms t JOIN booking_card_consents c ON c.booking_id=t.booking_id JOIN bookings b ON b.id=t.booking_id JOIN booking_occurrences o ON o.id=b.current_occurrence_id
    LEFT JOIN booking_attendance s ON s.booking_id=b.id WHERE b.state<>'cancelled' AND (o.end_at>?1 AND MAX(t.late_cancel_fee_cents, t.no_show_fee_cents)>0
      OR o.end_at<=?1 AND t.no_show_fee_cents>0 AND (s.status='no_show' OR s.status IS NULL AND o.end_at>strftime('%Y-%m-%dT%H:%M:%fZ',?1,'-30 days')) AND NOT EXISTS (SELECT 1 FROM payment_movements m WHERE m.booking_id=b.id AND m.kind='no_show_fee'))
  UNION ALL SELECT CASE WHEN e.is_coupon=1 THEN 'coupon' ELSE e.kind END, NULL, p.name, NULL, CASE WHEN e.kind='gift' AND e.is_coupon=0 AND e.state='active' THEN e.balance ELSE e.amount_cents END, e.currency FROM payment_entitlements e JOIN payment_products p ON p.id=e.product_id
    WHERE e.state IN ('pending','active','past_due') AND e.expires_at>?1 AND (e.kind<>'package' OR e.is_coupon=1 OR e.state='pending') AND (e.state='pending' OR e.balance>0 OR e.kind='membership')
  ORDER BY 1, 4, 3, 5`;
type PricedEvent = { title: string; amountCents: number; kind: "none" | "fixed" | "percent"; value: number };

async function fingerprintOf(value: unknown) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value))));
  return [...digest].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** The one currency an installation takes payment in. A change shows first what it touches and what it leaves, and is
 * carried out only against that same list. Money already agreed or paid is never converted. */
export class PaymentCurrency {
  constructor(private readonly db: D1Database) {}

  async current(): Promise<Currency> {
    return (await this.db.prepare("SELECT currency FROM payment_settings WHERE singleton_key='default'").first<{ currency: Currency }>())?.currency ?? "usd";
  }

  async preview(code: string): Promise<{ kind: "refused"; message: string } | { kind: "preview"; preview: CurrencyPreview }> {
    const to = code.toLowerCase();
    if (!isCurrency(to)) return { kind: "refused", message: currencyRefusal(code) };
    const [settings, reprices, keeps, deposits] = await this.db.batch<never>([
      this.db.prepare("SELECT currency, tax_enabled AS taxEnabled FROM payment_settings WHERE singleton_key='default'"),
      this.db.prepare(repriced), this.db.prepare(kept).bind(nowIso()),
      this.db.prepare("SELECT e.title, p.amount_cents AS amountCents, t.deposit_kind AS kind, t.deposit_value AS value FROM event_type_prices p JOIN event_types e ON e.id=p.event_type_id JOIN event_type_payment_terms t ON t.event_type_id=e.id WHERE t.deposit_kind<>'none' ORDER BY e.title, p.duration_minutes"),
    ]) as unknown as [D1Result<{ currency: Currency; taxEnabled: number }>, D1Result<RepricedAmount>, D1Result<KeptAmount>, D1Result<PricedEvent>];
    const saved = settings.results[0], from = saved?.currency ?? "usd", least = minimumCents(to), minimum = minimumText(to);
    const short = [
      ...reprices.results.filter(entry => entry.amountCents < least).map(entry => entry.eventTitle),
      ...deposits.results.filter(({ kind, value, amountCents }) => { const deposit = kind === "fixed" ? value : Math.round(amountCents * value / 100); return deposit < least || amountCents - deposit < least; }).map(entry => entry.title),
    ];
    const blocks = from === to ? [] : [
      ...(to !== "usd" && saved?.taxEnabled ? ["Sales tax is on. Dial calculates United States sales tax only. Turn it off first."] : []),
      ...(short.length ? [`Stripe charges at least ${minimum} in ${currencyCode(to)}. Raise the smaller amounts of ${[...new Set(short)].join(", ")} first: every price, fee, deposit and remainder after a deposit.`] : []),
    ];
    const notes = to === "usd" ? [] : [
      "Sales tax with Stripe Tax is for US dollars in the United States only. Your prices are what the client pays, so include any VAT or GST in them.",
      "The QuickBooks export takes payments in US dollars only.",
      "ACH Direct Debit is for US dollars only.",
      "A money limit in your company policy counts only for the currency it names and is never converted. If yours is in another currency, set it again in this one.",
    ];
    const lists = { from, to, reprices: reprices.results, keeps: keeps.results };
    return { kind: "preview", preview: { ...lists, blocks, notes, fingerprint: await fingerprintOf(lists) } };
  }

  /** Amounts for new business keep their number in the new currency. Every terms version moves on, so a card consent or
   * a waiting request that was shown the old currency is asked for again. */
  async change(code: string, fingerprint: string) {
    const outcome = await this.preview(code);
    if (outcome.kind === "refused") return outcome;
    const { preview } = outcome, { to } = preview, now = nowIso();
    if (preview.blocks.length) return { kind: "blocked" as const, preview };
    if (preview.fingerprint !== fingerprint) return { kind: "changed" as const, preview };
    if (preview.from === to) return { kind: "saved" as const, currency: to };
    const chosen = "(SELECT currency FROM payment_settings WHERE singleton_key='default')=?";
    await this.db.batch([
      this.db.prepare(`INSERT INTO payment_settings (singleton_key, currency, created_at, updated_at) VALUES ('default', ?, ?, ?)
        ON CONFLICT(singleton_key) DO UPDATE SET currency=excluded.currency, updated_at=excluded.updated_at WHERE excluded.currency='usd' OR payment_settings.tax_enabled=0`).bind(to, now, now),
      this.db.prepare(`UPDATE event_type_prices SET currency=?, updated_at=? WHERE ${chosen}`).bind(to, now, to),
      this.db.prepare(`UPDATE payment_products SET currency=?, updated_at=? WHERE is_coupon=0 AND ${chosen}`).bind(to, now, to),
      this.db.prepare(`UPDATE event_type_payment_terms SET terms_version=terms_version+1, updated_at=? WHERE ${chosen}`).bind(now, to),
    ]);
    return await this.current() === to ? { kind: "saved" as const, currency: to } : { kind: "changed" as const, preview: (await this.preview(code) as { preview: CurrencyPreview }).preview };
  }
}
