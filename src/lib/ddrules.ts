/** The rules for Direct Debit, with no network or database in them, so they can be tested on their own. */

export type DdInvoice = { kind: string; status: string; currency: string; balance: number; clientId: string | null };
export type DdMandate = { status: string } | null | undefined;
export type DdPast = { status: string }[];

/** Bacs, through Stripe, takes pounds only, and not less than this. */
export const MIN_COLLECT = 1;

/** Why an invoice cannot be collected by Direct Debit right now, or null when it can. */
export function whyNot(inv: DdInvoice, mandate: DdMandate, past: DdPast): string | null {
  if (inv.kind !== "invoice") return "A quote is never collected";
  if (inv.status === "draft") return "The invoice has not been sent yet";
  if (inv.status === "void") return "The invoice is void";
  if (inv.status === "paid" || inv.balance <= 0.005) return "Nothing is owed on it";
  if (inv.currency !== "GBP") return "Direct Debit collects in pounds only";
  if (inv.balance < MIN_COLLECT) return "The amount is too small to collect";
  if (!inv.clientId) return "The invoice has no client";
  if (!mandate) return "The client has not set up a Direct Debit";
  if (mandate.status !== "active") return mandate.status === "invited" ? "The client has not finished setting up their Direct Debit" : "The client's Direct Debit is no longer active";
  if (past.some((p) => p.status === "processing")) return "A collection for this invoice is already with the bank";
  if (past.some((p) => p.status === "waiting")) return "A collection for this invoice is already waiting for approval";
  return null;
}

/**
 * Whether Pearl OS should put a collection forward by itself. Only for a care plan invoice, and only once: after a
 * collection has failed or been skipped, the next try is a person's decision, never the routine's.
 */
export function shouldPropose(inv: DdInvoice & { planId: string | null }, mandate: DdMandate, past: DdPast): boolean {
  return !!inv.planId && past.length === 0 && whyNot(inv, mandate, past) === null;
}

/** What Stripe's state for a collection means here. */
export function outcome(status: string): "paid" | "failed" | "processing" {
  if (status === "succeeded") return "paid";
  if (status === "requires_payment_method" || status === "canceled" || status === "requires_action" || status === "requires_confirmation") return "failed";
  return "processing";
}

const WHY: Record<string, string> = {
  insufficient_funds: "There was not enough money in the account. The Direct Debit is still in place, so it can be tried again.",
  debit_not_authorized: "The client's bank says the payment was not authorised. The Direct Debit has been cancelled by the bank and a new one has to be set up.",
  account_closed: "The bank account has been closed. A new Direct Debit has to be set up.",
  bank_account_restricted: "The bank account cannot be debited. A new Direct Debit has to be set up.",
  debit_disputed: "The client disputed the payment with their bank.",
  no_account: "The bank could not find the account. A new Direct Debit has to be set up.",
  refer_to_customer: "The bank refused and says to ask the client.",
  charge_exceeds_source_limit: "The amount is over what this account can be debited in a week.",
  charge_exceeds_transaction_limit: "The amount is over the limit for one Direct Debit payment.",
  payment_method_unactivated: "The Direct Debit is not active yet.",
};
/** A bank's refusal in plain words. ends says the Direct Debit itself is finished and has to be set up again. */
export function failureWords(code: string, message: string): { why: string; ends: boolean } {
  const why = WHY[code] ?? (message ? `The bank refused: ${message.slice(0, 200)}` : "The bank refused the payment and gave no reason.");
  return { why, ends: ["debit_not_authorized", "account_closed", "bank_account_restricted", "no_account"].includes(code) };
}
