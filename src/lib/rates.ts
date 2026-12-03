import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { getSettings } from "./settings";
import { safeFetch } from "./netguard";
import { CURRENCIES, crossRates, parseEcb, rateOn, type Rate } from "./fx";

// The European Central Bank publishes its reference rates on working days at about 16:00 Central European Time. No key is needed.
const DAILY = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const NINETY = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml";

/** Every kept rate for the home currency. A few hundred rows at most. */
export async function keptRates(): Promise<Rate[]> {
  const home = (await getSettings()).currency;
  return db.select({ currency: t.fxRates.currency, day: t.fxRates.day, rate: t.fxRates.rate, source: t.fxRates.source }).from(t.fxRates).where(eq(t.fxRates.home, home));
}

/** The newest rate for each other currency, for showing on a page. */
export async function latestRates() {
  const home = (await getSettings()).currency, all = await keptRates();
  return CURRENCIES.filter((c) => c !== home).map((c) => rateOn(all, c, home)).filter((r): r is Rate => !!r);
}

/**
 * Fetches the published rates and keeps them. The first run takes ninety days of history so older payments can be
 * valued at the rate of their own day. A rate typed by a person for a day is never overwritten.
 */
export async function fetchRates(): Promise<{ kept: number; day: string }> {
  const home = (await getSettings()).currency;
  const [{ n }] = (await db.execute(sql`select count(*)::int as n from fx_rates where home = ${home} and source = 'ECB'`)) as unknown as { n: number }[];
  // PEARL_FX_URL is for automated tests on a closed machine only
  const url = process.env.PEARL_FX_URL ?? (n ? DAILY : NINETY);
  const res = await safeFetch(url, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/xml,text/xml" } });
  if (!res.ok) throw new Error(`The rate source answered ${res.status}`);
  const days = parseEcb((await res.text()).slice(0, 2_000_000));
  if (!days.length) throw new Error("The rate source sent a file with no rates in it");
  let kept = 0, newest = "";
  for (const d of days) {
    const rates = crossRates(d.perEur, home, CURRENCIES);
    for (const [currency, rate] of Object.entries(rates)) {
      const done = await db.insert(t.fxRates).values({ day: d.day, currency, home, rate, source: "ECB" })
        .onConflictDoUpdate({ target: [t.fxRates.day, t.fxRates.currency, t.fxRates.home], set: { rate }, setWhere: sql`${t.fxRates.source} <> 'manual'` }).returning({ id: t.fxRates.id });
      kept += done.length;
    }
    if (d.day > newest) newest = d.day;
  }
  if (!kept && !Object.keys(crossRates(days[0].perEur, home, CURRENCIES)).length) throw new Error(`The rate source has no rate for ${home}`);
  return { kept, day: newest };
}

/** A rate typed by a person, kept for today. It is used until a newer published rate arrives. */
export async function setManualRate(currency: string, rate: number) {
  const home = (await getSettings()).currency;
  const day = new Date().toISOString().slice(0, 10);
  await db.delete(t.fxRates).where(and(eq(t.fxRates.day, day), eq(t.fxRates.currency, currency), eq(t.fxRates.home, home)));
  await db.insert(t.fxRates).values({ day, currency, home, rate, source: "manual" });
}
