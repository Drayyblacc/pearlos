// What a requested change would do, in a form a person can read and a test can check. No database here.

export const CLIENT_FIELDS = ["name", "company", "email", "phone", "address", "status", "notes"] as const;
export const PLAN_FIELDS = ["description", "amount", "quantity", "currency", "interval", "nextDate", "leadDays", "dueDays", "active"] as const;

const WORDS: Record<string, string> = { name: "Contact name", company: "Company", email: "Email", phone: "Phone", address: "Address", status: "Status", notes: "Notes", description: "Description", amount: "Amount", quantity: "Quantity", currency: "Currency", interval: "Billed", nextDate: "Next period starts", leadDays: "Invoice raised days ahead", dueDays: "Days to pay", active: "Switched on" };

const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || String(a ?? "") === String(b ?? "");
export const show = (v: unknown) => (v === null || v === undefined || v === "" ? "empty" : v === true ? "yes" : v === false ? "no" : String(v));

export type FieldChange = { field: string; label: string; from: string; to: string };

/** The fields that differ, in the order given. */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>, fields: readonly string[]): FieldChange[] {
  return fields.filter((f) => f in after && !same(before[f], after[f])).map((f) => ({ field: f, label: WORDS[f] ?? f, from: show(before[f]), to: show(after[f]) }));
}

/** Only the changed fields, for keeping with the request. */
export function changedOnly(before: Record<string, unknown>, after: Record<string, unknown>, fields: readonly string[]) {
  const b: Record<string, unknown> = {}, a: Record<string, unknown> = {};
  for (const f of fields) if (f in after && !same(before[f], after[f])) { b[f] = before[f] ?? null; a[f] = after[f] ?? null; }
  return { before: b, after: a };
}

/**
 * Fields that have been changed by someone else since the request was made. Approving would silently undo that
 * person's change, so the request is refused and has to be made again from what is there now.
 */
export function conflicts(current: Record<string, unknown>, before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return Object.keys(after).filter((f) => !same(current[f], before[f]) && !same(current[f], after[f])).map((f) => WORDS[f] ?? f);
}
