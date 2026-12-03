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

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** The day of the month a plan's periods start on, taken from its first date. The last day of a month is kept as 31, meaning month end. */
export function anchorOf(first: Date) {
  const d = first.getUTCDate();
  return d === lastDay(first.getUTCFullYear(), first.getUTCMonth()) ? 31 : d;
}

/**
 * The start of the period after this one. A plan that starts on the 31st, or at month end, stays at month end:
 * 31 January is followed by 28 February and then 31 March, never by 3 March.
 */
export function nextPeriod(from: Date, interval: "monthly" | "yearly", anchorDay?: number | null) {
  const anchor = anchorDay || anchorOf(from);
  const months = from.getUTCFullYear() * 12 + from.getUTCMonth() + (interval === "yearly" ? 12 : 1);
  const y = Math.floor(months / 12), m = months % 12;
  return new Date(Date.UTC(y, m, Math.min(anchor, lastDay(y, m)), from.getUTCHours(), from.getUTCMinutes()));
}

export type BankLine = { key: string; date: string; amount: number; text: string };

/**
 * Reads a bank statement saved as a spreadsheet file (CSV), whatever the bank calls its columns, and returns the money that came in.
 * It looks for a date column, a description or reference, and either a paid in column or one signed amount.
 */
export function readStatement(csv: string): { lines: BankLine[]; problem?: string } {
  const rows: string[][] = [];
  let cell = "", row: string[] = [], quoted = false;
  const text = csv.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((c) => c.trim())) rows.push(row); row = []; }
    else cell += ch;
  }
  row.push(cell); if (row.some((c) => c.trim())) rows.push(row);
  if (rows.length < 2) return { lines: [], problem: "That file has no rows. Export the statement as CSV from your bank and upload that file." };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const find = (...names: RegExp[]) => head.findIndex((h) => names.some((n) => n.test(h)));
  const iDate = find(/^date$/, /date/), iIn = find(/paid in|money in|credit|^in$/), iOut = find(/paid out|money out|debit|^out$/), iAmt = find(/^amount$/, /amount|value/);
  const iId = find(/transaction id|^id$|reference number/);
  const texts = head.map((h, i) => (/description|reference|counterparty|payee|payer|name|details|narrative|memo|notes/.test(h) && i !== iId ? i : -1)).filter((i) => i > -1);
  if (iDate < 0 || (iIn < 0 && iAmt < 0)) return { lines: [], problem: "That file has no date column or no amount column, so it does not look like a bank statement." };
  const num = (v: string | undefined) => { const n = Number((v ?? "").replace(/[^0-9.\-]/g, "")); return Number.isFinite(n) ? n : 0; };
  const lines: BankLine[] = [];
  for (const r of rows.slice(1)) {
    const amount = iIn > -1 ? num(r[iIn]) : num(r[iAmt]) - (iOut > -1 ? num(r[iOut]) : 0);
    if (!(amount > 0)) continue;
    const words = texts.map((i) => (r[i] ?? "").trim()).filter(Boolean).join(" ").replace(/\s+/g, " ");
    const date = (r[iDate] ?? "").trim();
    lines.push({ key: (iId > -1 && r[iId]?.trim()) || `${date}|${amount.toFixed(2)}|${words}`.slice(0, 180), date, amount: Math.round(amount * 100) / 100, text: words });
  }
  return { lines };
}

/** Day first dates as banks in the UK write them (02/12/2026, 2 Dec 2026), or year first. Null when it cannot be read. */
export function bankDate(v: string): Date | null {
  const s = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/.exec(s);
  if (m) return new Date(Date.UTC(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1], 12));
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t);
}

export type OpenInvoice = { id: string; number: string; balance: number; currency: string; client: string };
export type Match = { invoice: OpenInvoice; sure: boolean; why: string } | null;

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Which open invoice a payment belongs to. The statement is in home money. Certain only when the payment quotes the
 * invoice number and the amount is that invoice's balance. A number with a different amount, or the client's name with
 * the right amount, is offered as a suggestion for a person to confirm. Anything else is left unmatched: money is never
 * filed on a guess.
 *
 * An invoice in another currency never arrives as its own figure, so `rateOf` says what one unit of that currency is
 * worth in home money and the amount counts as right when it is within five in a hundred of the balance at that rate.
 */
export function matchPayment(line: BankLine, open: OpenInvoice[], homeCurrency = "GBP", rateOf: (currency: string) => number | null = () => null): Match {
  const text = squash(line.text);
  const other = (i: OpenInvoice) => i.currency !== homeCurrency;
  const expected = (i: OpenInvoice) => (other(i) ? (rateOf(i.currency) ?? 0) * i.balance : i.balance);
  const sameMoney = (i: OpenInvoice) => (other(i) ? expected(i) > 0 && Math.abs(line.amount - expected(i)) <= expected(i) * 0.05 : Math.abs(i.balance - line.amount) < 0.005);
  const byNumber = open.filter((i) => text.includes(squash(i.number)));
  if (byNumber.length === 1) {
    const i = byNumber[0];
    if (!other(i)) return sameMoney(i) ? { invoice: i, sure: true, why: "quotes the invoice number and the amount matches" } : { invoice: i, sure: false, why: `quotes the invoice number but the amount differs from the ${i.balance.toFixed(2)} owed` };
    if (!expected(i)) return { invoice: i, sure: false, why: `quotes the invoice number, but no exchange rate is kept for ${i.currency} so the amount cannot be checked` };
    return sameMoney(i)
      ? { invoice: i, sure: true, why: `quotes the invoice number, and the amount is right for ${i.currency} ${i.balance.toFixed(2)} at the kept rate (about ${expected(i).toFixed(2)})` }
      : { invoice: i, sure: false, why: `quotes the invoice number, but ${i.currency} ${i.balance.toFixed(2)} is about ${expected(i).toFixed(2)} at the kept rate` };
  }
  const words = (name: string) => name.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length > 3 && !["LIMITED", "SERVICES", "GROUP", "CARE"].includes(w));
  const byName = open.filter((i) => sameMoney(i) && words(i.client).some((w) => text.includes(w)));
  if (byName.length === 1) return { invoice: byName[0], sure: false, why: other(byName[0]) ? `the payer's name matches and the amount is right for ${byName[0].currency} ${byName[0].balance.toFixed(2)} at the kept rate, but no invoice number was quoted` : "the payer's name and the amount match, but no invoice number was quoted" };
  return null;
}
