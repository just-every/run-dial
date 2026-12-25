/** Stripe's REST API and Connect OAuth endpoints, form-encoded as Stripe requires. The platform secret key
 * authenticates every call; a connected account is addressed with the Stripe-Account header. */
export class StripeApiError extends Error {
  constructor(readonly status: number, readonly code: string) { super(`stripe_${code}`); }
}

export type CheckoutSession = {
  id: string;
  url: string | null;
  mode?: "payment" | "setup" | "subscription";
  subscription?: string | null;
  status: "open" | "complete" | "expired";
  payment_status: "paid" | "unpaid" | "no_payment_required";
  amount_total: number | null;
  currency: string | null;
  payment_intent: string | null;
  setup_intent?: string | null;
  customer?: string | null;
  expires_at: number;
  metadata?: Record<string, string>;
};
/** The parts of Stripe's PaymentIntent, SetupIntent and Refund objects Dial reads; never card details. */
export type PaymentIntent = { id: string; status: string; amount: number; amount_received: number; amount_capturable: number; capture_method: "automatic" | "automatic_async" | "manual"; currency: string; customer: string | null; payment_method: string | null };
export type SetupIntent = { id: string; status: string; customer: string | null; payment_method: string | null };
export type Refund = { id: string; status: string; amount: number; currency: string; payment_intent: string | null };
/** PAY-005: a Stripe Tax calculation and an invoice, read only for their amounts, jurisdiction and hosted page. */
export type TaxCalculation = { id: string; amount_total: number; tax_amount_exclusive: number; tax_breakdown: Array<{ amount: number; taxability_reason?: string; tax_rate_details?: { display_name?: string; percentage_decimal?: string; state?: string | null; country?: string } }> };
export type Invoice = { id: string; number: string | null; status: string; total: number; currency: string; amount_due: number; amount_paid?: number; hosted_invoice_url: string | null; payment_intent?: string | null; metadata?: Record<string, string> };

const apiOrigin = "https://api.stripe.com";
const connectOrigin = "https://connect.stripe.com";

export class StripeApi {
  constructor(private readonly secretKey: string, private readonly transport: typeof fetch = fetch) {}

  static authorizeUrl(clientId: string, redirectUri: string, state: string) {
    const url = new URL("/oauth/authorize", connectOrigin);
    for (const [key, value] of Object.entries({ response_type: "code", client_id: clientId, scope: "read_write", redirect_uri: redirectUri, state })) url.searchParams.set(key, value);
    return url.toString();
  }

  async exchangeCode(code: string) {
    const body = await this.request<{ stripe_user_id?: unknown; livemode?: unknown }>(`${connectOrigin}/oauth/token`, { grant_type: "authorization_code", code });
    if (typeof body.stripe_user_id !== "string" || !/^acct_[A-Za-z0-9]+$/.test(body.stripe_user_id)) throw new StripeApiError(502, "invalid_oauth_response");
    return { accountId: body.stripe_user_id, livemode: body.livemode === true };
  }

  async deauthorize(clientId: string, accountId: string) {
    await this.request(`${connectOrigin}/oauth/deauthorize`, { client_id: clientId, stripe_user_id: accountId });
  }

  createCheckoutSession(accountId: string, params: Record<string, string>, idempotencyKey: string) {
    return this.request<CheckoutSession>(`${apiOrigin}/v1/checkout/sessions`, params, { account: accountId, idempotencyKey });
  }

  expireCheckoutSession(accountId: string, sessionId: string) {
    return this.request<CheckoutSession>(`${apiOrigin}/v1/checkout/sessions/${encodeURIComponent(sessionId)}/expire`, {}, { account: accountId });
  }

  getCheckoutSession(accountId: string, sessionId: string) {
    return this.request<CheckoutSession>(`${apiOrigin}/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, undefined, { account: accountId });
  }

  /** The Checkout a payment came from; undefined for a payment made any other way. */
  async checkoutSessionForIntent(accountId: string, intentId: string) {
    return (await this.request<{ data: CheckoutSession[] }>(`${apiOrigin}/v1/checkout/sessions?${new URLSearchParams({ payment_intent: intentId, limit: "1" })}`, undefined, { account: accountId })).data[0];
  }

  getPaymentIntent(accountId: string, id: string) {
    return this.request<PaymentIntent>(`${apiOrigin}/v1/payment_intents/${encodeURIComponent(id)}`, undefined, { account: accountId });
  }

  /** PAY-007: capture only the total the invitee authorized, using the durable approval command's key. */
  capturePaymentIntent(accountId: string, id: string, amountCents: number, idempotencyKey: string) {
    return this.request<PaymentIntent>(`${apiOrigin}/v1/payment_intents/${encodeURIComponent(id)}/capture`, { amount_to_capture: String(amountCents) }, { account: accountId, idempotencyKey });
  }

  /** Checkout permits direct cancellation only after its PaymentIntent reaches requires_capture. */
  cancelPaymentIntent(accountId: string, id: string, idempotencyKey: string, reason?: "duplicate" | "fraudulent" | "requested_by_customer" | "abandoned") {
    return this.request<PaymentIntent>(`${apiOrigin}/v1/payment_intents/${encodeURIComponent(id)}/cancel`, reason ? { cancellation_reason: reason } : {}, { account: accountId, idempotencyKey });
  }

  getSetupIntent(accountId: string, id: string) {
    return this.request<SetupIntent>(`${apiOrigin}/v1/setup_intents/${encodeURIComponent(id)}`, undefined, { account: accountId });
  }

  createSetupIntent(accountId: string, params: Record<string,string>, idempotencyKey: string) {
    return this.request<SetupIntent>(`${apiOrigin}/v1/setup_intents`,params,{account:accountId,idempotencyKey});
  }
  cancelSetupIntent(accountId:string,id:string,idempotencyKey:string) {
    return this.request<SetupIntent>(`${apiOrigin}/v1/setup_intents/${encodeURIComponent(id)}/cancel`,{cancellation_reason:"abandoned"},{account:accountId,idempotencyKey});
  }

  /** PAY-003: a refund of part or all of one captured payment. */
  createRefund(accountId: string, params: Record<string, string>, idempotencyKey: string) {
    return this.request<Refund>(`${apiOrigin}/v1/refunds`, params, { account: accountId, idempotencyKey });
  }

  getRefund(accountId: string, refundId: string) {
    return this.request<Refund>(`${apiOrigin}/v1/refunds/${encodeURIComponent(refundId)}`, undefined, { account: accountId });
  }

  /** PAY-003: a stated fee charged once to the invitee's saved card while they are not present. */
  chargeSavedCard(accountId: string, params: Record<string, string>, idempotencyKey: string) {
    return this.request<PaymentIntent>(`${apiOrigin}/v1/payment_intents`, { ...params, off_session: "true", confirm: "true" }, { account: accountId, idempotencyKey });
  }

  createTaxCalculation(accountId: string, params: Record<string, string>) {
    return this.request<TaxCalculation>(`${apiOrigin}/v1/tax/calculations`, params, { account: accountId });
  }

  createCustomer(accountId: string, params: Record<string, string>, idempotencyKey: string) {
    return this.request<{ id: string }>(`${apiOrigin}/v1/customers`, params, { account: accountId, idempotencyKey });
  }

  /** DATA-007: unset the personal fields Dial sends, and clear every metadata key. */
  anonymizeCustomer(accountId: string, customerId: string, idempotencyKey: string) {
    return this.request<{ id: string }>(`${apiOrigin}/v1/customers/${encodeURIComponent(customerId)}`, { email: "", name: "", phone: "", address: "", shipping: "", description: "", metadata: "" }, { account: accountId, idempotencyKey });
  }

  createInvoice(accountId: string, params: Record<string, string>, idempotencyKey: string) {
    return this.request<Invoice>(`${apiOrigin}/v1/invoices`, params, { account: accountId, idempotencyKey });
  }

  getInvoice(accountId: string, invoiceId: string) {
    return this.request<Invoice>(`${apiOrigin}/v1/invoices/${encodeURIComponent(invoiceId)}`, undefined, { account: accountId });
  }

  /** Every invoice of one customer, or of one span of time. */
  async listInvoices(accountId: string, filter: Record<string, string>) {
    const invoices: Invoice[] = [];
    for (let after: string | undefined; ;) {
      const page = await this.request<{ data: Invoice[]; has_more: boolean }>(`${apiOrigin}/v1/invoices?${new URLSearchParams({ ...filter, limit: "100", ...(after ? { starting_after: after } : {}) })}`, undefined, { account: accountId });
      if (!Array.isArray(page.data)) throw new StripeApiError(502, "invalid_invoice_list");
      invoices.push(...page.data);
      if (!page.has_more) return invoices;
      const last = page.data.at(-1)?.id;
      if (!last || last === after) throw new StripeApiError(502, "invalid_pagination");
      after = last;
    }
  }

  /** Stripe voids an invoice that was sent; one still being written is deleted. */
  deleteDraftInvoice(accountId: string, invoiceId: string) {
    return this.request<{ id: string }>(`${apiOrigin}/v1/invoices/${encodeURIComponent(invoiceId)}`, undefined, { account: accountId }, "DELETE");
  }

  createInvoiceItem(accountId: string, params: Record<string, string>, idempotencyKey: string) {
    return this.request<{ id: string }>(`${apiOrigin}/v1/invoiceitems`, params, { account: accountId, idempotencyKey });
  }

  finalizeInvoice(accountId: string, invoiceId: string, idempotencyKey: string) {
    return this.request<Invoice>(`${apiOrigin}/v1/invoices/${encodeURIComponent(invoiceId)}/finalize`, { auto_advance: "false" }, { account: accountId, idempotencyKey });
  }

  /** D4: a cancelled booking's open invoice can no longer be paid. */
  voidInvoice(accountId: string, invoiceId: string, idempotencyKey: string) {
    return this.request<Invoice>(`${apiOrigin}/v1/invoices/${encodeURIComponent(invoiceId)}/void`, {}, { account: accountId, idempotencyKey });
  }

  detachPaymentMethod(accountId: string, paymentMethodId: string, idempotencyKey?: string) {
    return this.request<{ id: string }>(`${apiOrigin}/v1/payment_methods/${encodeURIComponent(paymentMethodId)}/detach`, {}, { account: accountId, idempotencyKey });
  }

  /** A payment's successful charges with the balance transaction that carries Stripe's fee. */
  async settledCharges(accountId:string,intentId:string) {
    const page=await this.request<{data:Array<Record<string,unknown>>}>(`${apiOrigin}/v1/charges?${new URLSearchParams({payment_intent:intentId,limit:'10','expand[]':'data.balance_transaction'})}`,undefined,{account:accountId});
    return page.data.filter(charge=>charge.status==='succeeded');
  }
  balanceTransaction(accountId:string,id:string) { return this.request<{id:string;fee:number;currency:string}>(`${apiOrigin}/v1/balance_transactions/${encodeURIComponent(id)}`,undefined,{account:accountId}); }
  async chargeRefunds(accountId:string,chargeId:string){
    const refunds:Array<Record<string,unknown>>=[];let after:string|undefined;
    for(;;){const params=new URLSearchParams({charge:chargeId,limit:'100'});if(after)params.set('starting_after',after);
      const page=await this.request<{data:Array<Record<string,unknown>>;has_more:boolean}>(`${apiOrigin}/v1/refunds?${params}`,undefined,{account:accountId});
      if(!Array.isArray(page.data))throw new StripeApiError(502,'invalid_refund_list');refunds.push(...page.data);if(!page.has_more)break;
      const last=page.data.at(-1)?.id;if(typeof last!=='string'||last===after)throw new StripeApiError(502,'invalid_pagination');after=last;
    }return refunds;
  }
  async payoutTransactions(accountId:string,payoutId:string) {
    const transactions:Array<{id:string;net:number;currency:string;source?:{id:string;payment_intent?:string}}>=[];
    let after:string|undefined;
    for(;;){const params=new URLSearchParams({payout:payoutId,limit:'100','expand[]':'data.source'});if(after)params.set('starting_after',after);
      const page=await this.request<{data:Array<{id:string;net:number;currency:string;source?:{id:string;payment_intent?:string}}>;has_more:boolean}>(`${apiOrigin}/v1/balance_transactions?${params}`,undefined,{account:accountId});
      if(!Array.isArray(page.data)||page.data.some(row=>!row.id||!Number.isInteger(row.net)||!/^[a-z]{3}$/.test(row.currency)))throw new StripeApiError(502,'invalid_balance_transactions');
      transactions.push(...page.data);if(!page.has_more)break;if(!page.data.length||after===page.data.at(-1)!.id)throw new StripeApiError(502,'invalid_pagination');after=page.data.at(-1)!.id;
    }return transactions;
  }

  getAppointmentSubscription(accountId:string,id:string) {
    return this.request<{id:string;status:string;customer?:string|null;metadata?:Record<string,string>;items?:{data:Array<{current_period_start:number;current_period_end:number}>}}>(`${apiOrigin}/v1/subscriptions/${encodeURIComponent(id)}`,undefined,{account:accountId});
  }
  cancelAppointmentSubscription(accountId:string,id:string,idempotencyKey:string) {
    return this.request<{id:string;status:string}>(`${apiOrigin}/v1/subscriptions/${encodeURIComponent(id)}`,undefined,{account:accountId,idempotencyKey},"DELETE");
  }

  private async request<T>(url: string, form?: Record<string, string>, options: { account?: string; idempotencyKey?: string } = {}, method?:string): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.secretKey}` };
    if (form) headers["content-type"] = "application/x-www-form-urlencoded";
    if (options.account) headers["stripe-account"] = options.account;
    if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey;
    const response = await this.transport(url, { method: method ?? (form ? "POST" : "GET"), headers, ...(form ? { body: new URLSearchParams(form).toString() } : {}) });
    const body = await response.json().catch(() => undefined) as (T & { error?: { code?: unknown; type?: unknown } | string }) | undefined;
    if (!response.ok || !body) {
      // Only Stripe's machine code leaves this boundary; messages can echo request values.
      const error = body?.error;
      const code = typeof error === "string" ? error : typeof error?.code === "string" ? error.code : typeof error?.type === "string" ? error.type : "unavailable";
      throw new StripeApiError(response.status, code.replace(/[^a-z0-9_]/gi, "").slice(0, 80) || "unavailable");
    }
    return body;
  }
}
