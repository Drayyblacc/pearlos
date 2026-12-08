import "server-only";
import { getSecret } from "./secrets";

// PEARL_STRIPE_BASE is for tests only.
const BASE = (process.env.PEARL_STRIPE_BASE || "https://api.stripe.com").replace(/\/$/, "");

/** once: a key Stripe uses to make sure a request that is sent twice only ever acts once. */
async function stripe(path: string, init?: { method?: string; body?: Record<string, string>; once?: string }) {
  const key = await getSecret("STRIPE_SECRET_KEY");
  if (!key) throw new Error("Stripe is not connected. Add the secret key in Settings, Connections.");
  const r = await fetch(`${BASE}/v1/${path}`, {
    method: init?.method ?? (init?.body ? "POST" : "GET"),
    headers: { authorization: `Bearer ${key}`, ...(init?.body ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...(init?.once ? { "idempotency-key": init.once } : {}) },
    body: init?.body ? new URLSearchParams(init.body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Stripe: ${j.error?.message ?? r.status}`);
  return j;
}

export const stripeConfigured = async () => !!(await getSecret("STRIPE_SECRET_KEY"));
export const testStripe = () => stripe("balance");

/** One reusable payment link for the amount still owed on an invoice. */
export async function createPaymentLink(inv: { id: string; number: string; currency: string }, amount: number, clientName?: string | null) {
  const price = await stripe("prices", { body: {
    currency: inv.currency.toLowerCase(),
    unit_amount: String(Math.round(amount * 100)),
    "product_data[name]": `Invoice ${inv.number}${clientName ? ` for ${clientName}` : ""}`,
  } });
  const link = await stripe("payment_links", { body: {
    "line_items[0][price]": price.id, "line_items[0][quantity]": "1",
    "metadata[invoice_id]": inv.id, "metadata[invoice_number]": inv.number,
    "payment_intent_data[metadata][invoice_id]": inv.id,
    "after_completion[type]": "hosted_confirmation",
    "after_completion[hosted_confirmation][custom_message]": `Thank you. Payment for ${inv.number} received.`,
  } });
  return { id: link.id as string, url: link.url as string };
}

/** Completed payments made through a payment link, amounts in major units. */
export async function paidThroughLink(linkId: string) {
  const j = await stripe(`checkout/sessions?payment_link=${encodeURIComponent(linkId)}&status=complete&limit=20`);
  return (j.data as { id: string; amount_total: number; payment_status: string; created: number }[])
    .filter((x) => x.payment_status === "paid").map((x) => ({ id: x.id, amount: x.amount_total / 100, paidAt: new Date(x.created * 1000) }));
}

export async function deactivateLink(linkId: string) {
  await stripe(`payment_links/${linkId}`, { body: { active: "false" } });
}

/* ---------------- Direct Debit (Bacs) ---------------- */

const live = async () => ((await getSecret("STRIPE_SECRET_KEY")) ?? "").startsWith("sk_live_");
export const stripeIsLive = live;

/** The Stripe customer a client's Direct Debit hangs from. */
export async function createCustomer(c: { id: string; name: string; email: string | null }) {
  const j = await stripe("customers", { body: { name: c.name.slice(0, 200), ...(c.email ? { email: c.email } : {}), "metadata[pearl_client_id]": c.id }, once: `pearl-customer-${c.id}` });
  return j.id as string;
}

/** A page hosted by Stripe where the client gives their bank details and agrees to the Direct Debit. Good for about a day. */
export async function createMandatePage(customerId: string, clientId: string, backTo: string) {
  const j = await stripe("checkout/sessions", { body: { customer: customerId, currency: "gbp", mode: "setup", "payment_method_types[0]": "bacs_debit", success_url: backTo, cancel_url: backTo, "metadata[pearl_client_id]": clientId } });
  return { id: j.id as string, url: j.url as string, expiresAt: j.expires_at ? new Date(j.expires_at * 1000) : null };
}

/** Whether the client finished the page, and what it produced. */
export async function readMandatePage(sessionId: string) {
  const j = await stripe(`checkout/sessions/${encodeURIComponent(sessionId)}?expand[]=setup_intent`);
  const si = j.setup_intent && typeof j.setup_intent === "object" ? j.setup_intent : null;
  return { status: String(j.status ?? ""), paymentMethod: (si?.payment_method ?? null) as string | null, mandate: (si?.mandate ?? null) as string | null, setupIntent: (si?.id ?? null) as string | null };
}

export async function readMandate(id: string) {
  const j = await stripe(`mandates/${encodeURIComponent(id)}`);
  return { status: String(j.status ?? "") }; // active, inactive, pending
}

export async function readBankDetails(paymentMethodId: string) {
  const j = await stripe(`payment_methods/${encodeURIComponent(paymentMethodId)}`);
  return { last4: String(j.bacs_debit?.last4 ?? ""), sortCode: String(j.bacs_debit?.sort_code ?? "") };
}

/** Asks the bank for the money. once makes a second press, or a retry after a lost answer, the same request and never a second debit. */
export async function collectByDebit(a: { customerId: string; paymentMethodId: string; mandateId: string | null; amount: number; invoiceId: string; invoiceNumber: string; once: string }) {
  const j = await stripe("payment_intents", { once: a.once, body: {
    amount: String(Math.round(a.amount * 100)), currency: "gbp", customer: a.customerId, payment_method: a.paymentMethodId, "payment_method_types[0]": "bacs_debit",
    confirm: "true", off_session: "true", ...(a.mandateId ? { mandate: a.mandateId } : {}), description: `Invoice ${a.invoiceNumber}`,
    "metadata[invoice_id]": a.invoiceId, "metadata[invoice_number]": a.invoiceNumber,
  } });
  return readIntent(j);
}

type Intent = { id: string; status: string; amount: number; failure: string; failureCode: string };
const readIntent = (j: Record<string, unknown>): Intent => {
  const err = (j.last_payment_error ?? {}) as { code?: string; message?: string };
  return { id: String(j.id), status: String(j.status ?? ""), amount: Number(j.amount ?? 0) / 100, failure: String(err.message ?? ""), failureCode: String(err.code ?? "") };
};
export async function readCollection(intentId: string) {
  return readIntent(await stripe(`payment_intents/${encodeURIComponent(intentId)}`));
}

/** Stops a Direct Debit: the bank details are detached and can never be charged again. */
export async function endMandate(paymentMethodId: string) {
  await stripe(`payment_methods/${encodeURIComponent(paymentMethodId)}/detach`, { body: {} });
}
