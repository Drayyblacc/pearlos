import "server-only";
import { getSecret } from "./secrets";

async function stripe(path: string, init?: { method?: string; body?: Record<string, string> }) {
  const key = await getSecret("STRIPE_SECRET_KEY");
  if (!key) throw new Error("Stripe is not connected. Add the secret key in Settings, Connections.");
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: init?.method ?? (init?.body ? "POST" : "GET"),
    headers: { authorization: `Bearer ${key}`, ...(init?.body ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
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
