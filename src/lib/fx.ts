// Exchange rate arithmetic with no database or network in it, so every rule here is tested.

export const CURRENCIES = ["GBP", "USD", "EUR", "ZAR"] as const;

/** One kept rate: how much home money one unit of `currency` was worth on `day` (YYYY-MM-DD). */
export type Rate = { currency: string; day: string; rate: number; source: string };

/**
 * Reads the European Central Bank reference file. Each day gives how many units of each currency one euro buys.
 * The same reader takes the one day file and the ninety day file.
 */
export function parseEcb(xml: string): { day: string; perEur: Record<string, number> }[] {
  const days: { day: string; perEur: Record<string, number> }[] = [];
  const block = /<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/g;
  for (let m = block.exec(xml); m; m = block.exec(xml)) {
    const perEur: Record<string, number> = { EUR: 1 };
    const line = /<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]\s*\/>/g;
    for (let c = line.exec(m[2]); c; c = line.exec(m[2])) { const n = Number(c[2]); if (n > 0 && Number.isFinite(n)) perEur[c[1]] = n; }
    if (Object.keys(perEur).length > 1) days.push({ day: m[1], perEur });
  }
  return days;
}

/** Turns euro based figures into "one unit of X is worth this much home money". Currencies the file lacks are left out. */
export function crossRates(perEur: Record<string, number>, home: string, wanted: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  const h = perEur[home];
  if (!h) return out;
  for (const c of wanted) if (c !== home && perEur[c]) out[c] = h / perEur[c];
  return out;
}

const dayOf = (d: Date | string) => (typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10));

/**
 * The rate to use for a currency on a day: the newest kept on or before that day, or the oldest kept if the day is
 * earlier than anything kept. Home money is always 1. Null when no rate has ever been kept for the currency.
 */
export function rateOn(rates: Rate[], currency: string, home: string, day?: Date | string): Rate | null {
  if (currency === home) return { currency, day: day ? dayOf(day) : "", rate: 1, source: "home" };
  const mine = rates.filter((r) => r.currency === currency).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  if (!mine.length) return null;
  if (!day) return mine[mine.length - 1];
  const d = dayOf(day);
  let best: Rate | null = null;
  for (const r of mine) if (r.day <= d) best = r;
  return best ?? mine[0];
}

/** A payment in home money is "about right" for an amount owed when it is within five in a hundred of it. */
export function closeEnough(received: number, expected: number) {
  return expected > 0 && Math.abs(received - expected) <= expected * 0.05;
}

/**
 * How much of an invoice in another currency a home money payment settles. Rates move and banks take fees, so a
 * payment close to the whole balance settles all of it; anything else settles its share at the rate.
 */
export function settles(received: number, balance: number, rate: number) {
  if (!(rate > 0) || !(received > 0)) return 0;
  if (closeEnough(received, balance * rate)) return Math.round(balance * 100) / 100;
  return Math.min(Math.round(balance * 100) / 100, Math.round((received / rate) * 100) / 100);
}

export type MoneyInvoice = {
  status: string; currency: string; dueDate: Date | null; total: number;
  payments: { amount: number; homeAmount: number | null; paidAt: Date }[];
};

export type Totals = {
  received: number; outstanding: number; overdue: number; overdueCount: number; drafts: number;
  /** the part of each figure worked out from a rate and not from money that actually arrived */
  estimated: { received: number; outstanding: number; overdue: number };
  /** income by month, keyed YYYY-MM */
  byMonth: Record<string, number>;
  /** what is owed in each other currency, in its own money and in home money */
  foreign: { currency: string; owed: number; home: number; rate: number; day: string; source: string }[];
  /** currencies with invoices but no kept rate; their invoices are in none of the figures */
  missing: string[];
};

/**
 * The headline figures in home money, every currency included.
 *  - Money received on an invoice in another currency counts as the home money that arrived when that was recorded,
 *    otherwise as an estimate at the rate of the day it was paid.
 *  - Money still owed in another currency is an estimate at the newest rate, because the true figure is only known when it lands.
 */
export function summarise(invoices: MoneyInvoice[], rates: Rate[], home: string, now = new Date()): Totals {
  const t: Totals = { received: 0, outstanding: 0, overdue: 0, overdueCount: 0, drafts: 0, estimated: { received: 0, outstanding: 0, overdue: 0 }, byMonth: {}, foreign: [], missing: [] };
  const foreign = new Map<string, { owed: number; home: number; rate: Rate }>();
  for (const i of invoices) {
    if (i.status === "void") continue;
    const other = i.currency !== home;
    const today = rateOn(rates, i.currency, home);
    if (!today) { if (!t.missing.includes(i.currency)) t.missing.push(i.currency); continue; }
    let paid = 0;
    for (const p of i.payments) {
      paid += p.amount;
      const known = !other || p.homeAmount != null;
      const value = !other ? p.amount : p.homeAmount != null ? p.homeAmount : p.amount * (rateOn(rates, i.currency, home, p.paidAt) ?? today).rate;
      t.received += value;
      if (!known) t.estimated.received += value;
      const month = p.paidAt.toISOString().slice(0, 7);
      t.byMonth[month] = (t.byMonth[month] ?? 0) + value;
    }
    if (i.status === "draft") { t.drafts += i.total * today.rate; continue; }
    // an invoice marked paid by hand owes nothing, whether or not its payment was recorded
    const balance = i.status === "paid" ? 0 : i.total - paid;
    const value = balance * today.rate;
    t.outstanding += value;
    if (other) t.estimated.outstanding += value;
    const late = !!i.dueDate && i.dueDate < now && balance > 0.005;
    if (late) { t.overdue += value; t.overdueCount++; if (other) t.estimated.overdue += value; }
    if (other && balance > 0.005) {
      const f = foreign.get(i.currency) ?? { owed: 0, home: 0, rate: today };
      f.owed += balance; f.home += value; foreign.set(i.currency, f);
    }
  }
  t.foreign = [...foreign].map(([currency, f]) => ({ currency, owed: f.owed, home: f.home, rate: f.rate.rate, day: f.rate.day, source: f.rate.source }));
  return t;
}
