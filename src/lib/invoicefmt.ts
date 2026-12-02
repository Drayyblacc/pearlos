const TZ = "Europe/London";

/** 2 December 2026: the long form used on the face of an invoice. */
export const longDate = (d: Date | string | null | undefined) => (d ? new Date(d).toLocaleDateString("en-GB", { timeZone: TZ, day: "numeric", month: "long", year: "numeric" }) : "");
const shortDate = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });

/** 2 Dec 2026 to 1 Jan 2027: what a line covers. The last day is the day before the next period begins. */
export function periodText(from: Date, interval: "monthly" | "yearly") {
  const end = new Date(from);
  if (interval === "yearly") end.setFullYear(end.getFullYear() + 1); else end.setMonth(end.getMonth() + 1);
  end.setDate(end.getDate() - 1);
  return `${shortDate(from)} to ${shortDate(end)}`;
}

/**
 * The next number in the house form INV-2026-032. Numbers already used this year count whether they were written
 * with or without the dashes, and `startAt` lets a sequence begun outside this system carry on from where it was.
 */
export function nextNumber(prefix: string, year: number, existing: string[], startAt = 1) {
  const p = prefix.replace(/[^A-Za-z0-9]+$/g, "").toUpperCase() || "INV";
  const seen = new RegExp(`^${p}-?${year}-?(\\d+)$`, "i");
  const highest = existing.reduce((m, n) => { const hit = seen.exec(n.trim()); return hit ? Math.max(m, Number(hit[1])) : m; }, 0);
  return `${p}-${year}-${String(Math.max(highest + 1, Math.floor(startAt) || 1)).padStart(3, "0")}`;
}

/** 112233 or 11 22 33 becomes 11-22-33. Anything that is not six digits is left as typed. */
export function sortCode(v: string) {
  const d = v.replace(/\D/g, "");
  return d.length === 6 ? `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}` : v.trim();
}

type Co = { name: string; address: string; vatNumber: string; number: string; registeredIn: string };
/** The line at the foot of the page that the law asks a company to show: its name, where it is registered, its number and its address. */
export function legalLine(c: Co) {
  const where = [c.registeredIn ? `registered in ${c.registeredIn}` : "", c.number ? `company no. ${c.number}` : "", c.address.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join(", ")].filter(Boolean).join(", ");
  return `${[c.name, where].filter(Boolean).join(", ")}. ${c.vatNumber ? `VAT no. ${c.vatNumber}` : "Not VAT registered"}.`;
}

type Bank = { payee: string; name: string; sortCode: string; account: string };
/** Bank details as plain lines for an email, from the same fields the invoice prints. Empty when none are set. */
export function bankText(company: { name: string; bank: Bank; bankDetails: string }) {
  const b = company.bank;
  if (!b.account && !b.sortCode) return company.bankDetails.trim();
  return [`Account name: ${b.payee || company.name}`, b.name && `Bank: ${b.name}`, b.sortCode && `Sort code: ${sortCode(b.sortCode)}`, b.account && `Account number: ${b.account}`].filter(Boolean).join("\n");
}
