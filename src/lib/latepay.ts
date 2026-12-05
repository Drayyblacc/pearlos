// Statutory late payment figures under the Late Payment of Commercial Debts (Interest) Act 1998.
// No database or network here, so every rule is tested.
//
// The rules this follows:
//  - Interest is simple, at 8 percentage points above the Bank of England base rate.
//  - The base rate used is fixed for six months at a time: the rate in force on 31 December applies to
//    1 January to 30 June, and the rate in force on 30 June applies to 1 July to 31 December.
//  - A fixed sum is owed on top: 40 pounds for a debt under 1,000, 70 under 10,000, 100 from 10,000.
//  - It covers business to business debts only, and not where the contract sets its own interest rate.

/** The base rate, in percent, that applies from the first day of a half year (YYYY-01-01 or YYYY-07-01). */
export type BaseRate = { from: string; base: number };

// 31 Dec 2024: 4.75. 30 Jun 2025: 4.25. 31 Dec 2025: 3.75. 30 Jun 2026: 3.75. Kept in Settings so they can be corrected and added to.
export const DEFAULT_BASE_RATES: BaseRate[] = [
  { from: "2025-01-01", base: 4.75 },
  { from: "2025-07-01", base: 4.25 },
  { from: "2026-01-01", base: 3.75 },
  { from: "2026-07-01", base: 3.75 },
];

export const STATUTORY_MARGIN = 8;

export function fixedSum(debt: number) {
  if (!(debt > 0)) return 0;
  return debt < 1000 ? 40 : debt < 10000 ? 70 : 100;
}

const DAY = 864e5;
const utcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const halfStart = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() < 6 ? 0 : 6, 1); };
const nextHalf = (ms: number) => { const d = new Date(ms); return d.getUTCMonth() < 6 ? Date.UTC(d.getUTCFullYear(), 6, 1) : Date.UTC(d.getUTCFullYear() + 1, 0, 1); };
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export type LatePeriod = { from: string; to: string; days: number; rate: number; interest: number };
export type LatePayment = {
  days: number; interest: number; fixed: number; total: number; periods: LatePeriod[];
  /** half years with no base rate entered; the newest earlier rate was used for them */
  missing: string[];
};

/**
 * What the law adds to an overdue business debt as of `today`. Interest runs from the day after the due date.
 * It is worked out on the amount still owed, so interest on a part already paid late is left out: the figure
 * is never more than is due. Null when nothing is overdue or no rate is known at all.
 */
export function latePayment(balance: number, dueDate: Date, today: Date, rates: BaseRate[]): LatePayment | null {
  const start = utcDay(dueDate) + DAY, end = utcDay(today);
  if (!(balance > 0.005) || end < start) return null;
  const table = [...rates].filter((r) => /^\d{4}-(01|07)-01$/.test(r.from) && Number.isFinite(r.base) && r.base >= 0).sort((a, b) => (a.from < b.from ? -1 : 1));
  if (!table.length) return null;
  const periods: LatePeriod[] = [], missing: string[] = [];
  for (let from = start; from <= end; ) {
    const half = halfStart(from), to = Math.min(end, nextHalf(from) - DAY), key = iso(half);
    let entry = table.find((r) => r.from === key);
    if (!entry) {
      // no figure entered for this half year: fall back to the newest earlier one, or the oldest known, and say so
      entry = [...table].reverse().find((r) => r.from < key) ?? table[0];
      missing.push(key);
    }
    const days = Math.round((to - from) / DAY) + 1, rate = entry.base + STATUTORY_MARGIN;
    periods.push({ from: iso(from), to: iso(to), days, rate, interest: (balance * rate / 100) * days / 365 });
    from = to + DAY;
  }
  const interest = Math.round(periods.reduce((a, p) => a + p.interest, 0) * 100) / 100;
  const fixed = fixedSum(balance);
  return { days: periods.reduce((a, p) => a + p.days, 0), interest, fixed, total: Math.round((interest + fixed) * 100) / 100, periods, missing };
}

/** Reads the Settings box: one half year per line, "2026-07-01 3.75". Lines that cannot be read are returned so they can be shown. */
export function readBaseRates(text: string): { rates: BaseRate[]; bad: string[] } {
  const rates: BaseRate[] = [], bad: string[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const m = /^(\d{4})-(01|07)-01[\s,:=]+(\d{1,2}(?:\.\d{1,3})?)\s*%?$/.exec(line);
    if (!m || Number(m[3]) > 25) { bad.push(line); continue; }
    const from = `${m[1]}-${m[2]}-01`;
    if (rates.some((r) => r.from === from)) { bad.push(line); continue; }
    rates.push({ from, base: Number(m[3]) });
  }
  return { rates: rates.sort((a, b) => (a.from < b.from ? -1 : 1)), bad };
}

export const baseRatesText = (rates: BaseRate[]) => [...rates].sort((a, b) => (a.from < b.from ? -1 : 1)).map((r) => `${r.from} ${r.base}`).join("\n");
