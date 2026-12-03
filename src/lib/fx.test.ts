import { describe, expect, it } from "vitest";
import { closeEnough, crossRates, parseEcb, rateOn, settles, summarise, type MoneyInvoice, type Rate } from "./fx";
import { matchPayment } from "./invoicefmt";

const FILE = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
<gesmes:subject>Reference rates</gesmes:subject>
<Cube>
<Cube time='2026-12-01'>
<Cube currency='USD' rate='1.2500'/>
<Cube currency='GBP' rate='0.8000'/>
<Cube currency='ZAR' rate='20.0000'/>
</Cube>
<Cube time="2026-11-30">
<Cube currency="USD" rate="1.0000"/>
<Cube currency="GBP" rate="0.8000"/>
</Cube>
</Cube>
</gesmes:Envelope>`;

describe("reading the published rates", () => {
  it("reads each day with its currencies, in either quote style", () => {
    const days = parseEcb(FILE);
    expect(days.map((d) => d.day)).toEqual(["2026-12-01", "2026-11-30"]);
    expect(days[0].perEur).toEqual({ EUR: 1, USD: 1.25, GBP: 0.8, ZAR: 20 });
  });
  it("gives nothing for a page that is not the rates file", () => { expect(parseEcb("<html>Service unavailable</html>")).toEqual([]); });
  it("works out what one unit is worth in home money", () => {
    const r = crossRates(parseEcb(FILE)[0].perEur, "GBP", ["GBP", "USD", "EUR", "ZAR"]);
    expect(r.ZAR).toBeCloseTo(0.04, 10);   // 20 rand to the euro, 0.80 pounds to the euro
    expect(r.USD).toBeCloseTo(0.64, 10);
    expect(r.EUR).toBeCloseTo(0.8, 10);
    expect(r.GBP).toBeUndefined();
  });
  it("leaves out a currency the file lacks, and everything when the home currency is missing", () => {
    expect(crossRates(parseEcb(FILE)[1].perEur, "GBP", ["ZAR", "USD"])).toEqual({ USD: 0.8 });
    expect(crossRates({ EUR: 1, USD: 1.1 }, "GBP", ["USD"])).toEqual({});
  });
});

const rates: Rate[] = [
  { currency: "ZAR", day: "2026-11-02", rate: 0.05, source: "ECB" },
  { currency: "ZAR", day: "2026-12-01", rate: 0.04, source: "ECB" },
  { currency: "USD", day: "2026-12-01", rate: 0.8, source: "ECB" },
];

describe("choosing a rate", () => {
  it("is always 1 for home money", () => { expect(rateOn(rates, "GBP", "GBP")?.rate).toBe(1); });
  it("takes the newest when no day is given", () => { expect(rateOn(rates, "ZAR", "GBP")?.rate).toBe(0.04); });
  it("takes the newest on or before the day", () => {
    expect(rateOn(rates, "ZAR", "GBP", "2026-11-20")?.rate).toBe(0.05);
    expect(rateOn(rates, "ZAR", "GBP", new Date("2026-12-01T23:00:00Z"))?.rate).toBe(0.04);
  });
  it("falls back to the oldest kept for a day before any rate", () => { expect(rateOn(rates, "ZAR", "GBP", "2026-01-01")?.rate).toBe(0.05); });
  it("says so when no rate was ever kept", () => { expect(rateOn(rates, "EUR", "GBP")).toBeNull(); });
});

describe("a home money payment against an invoice in another currency", () => {
  it("counts as right within five in a hundred", () => {
    expect(closeEnough(400, 400)).toBe(true);
    expect(closeEnough(381, 400)).toBe(true);
    expect(closeEnough(379, 400)).toBe(false);
    expect(closeEnough(421, 400)).toBe(false);
    expect(closeEnough(5, 0)).toBe(false);
  });
  it("settles the whole balance when close, otherwise its share at the rate, never more than is owed", () => {
    expect(settles(392, 10000, 0.04)).toBe(10000);       // fees and a moved rate
    expect(settles(200, 10000, 0.04)).toBe(5000);        // a part payment
    expect(settles(900, 10000, 0.04)).toBe(10000);       // an overpayment is capped at what is owed
    expect(settles(100, 10000, 0)).toBe(0);              // no rate, so a person must say
  });
});

const inv = (o: Partial<MoneyInvoice>): MoneyInvoice => ({ status: "sent", currency: "GBP", dueDate: null, total: 0, payments: [], ...o });
const now = new Date("2026-12-03T12:00:00Z");

describe("headline figures in home money", () => {
  it("adds every currency, marking what is an estimate", () => {
    const t = summarise([
      inv({ total: 100 }),                                                              // 100 pounds owed
      inv({ currency: "ZAR", total: 10000, dueDate: new Date("2026-11-01") }),          // 10000 rand overdue = 400
      inv({ currency: "USD", total: 50, status: "draft" }),                             // a draft worth 40
    ], rates, "GBP", now);
    expect(t.outstanding).toBeCloseTo(500, 6);
    expect(t.estimated.outstanding).toBeCloseTo(400, 6);
    expect(t.overdue).toBeCloseTo(400, 6);
    expect(t.overdueCount).toBe(1);
    expect(t.drafts).toBeCloseTo(40, 6);
    expect(t.foreign).toEqual([{ currency: "ZAR", owed: 10000, home: 400, rate: 0.04, day: "2026-12-01", source: "ECB" }]);
    expect(t.missing).toEqual([]);
  });
  it("counts the home money that arrived when it is known, and the rate of the payment day when it is not", () => {
    const t = summarise([
      inv({ total: 100, status: "paid", payments: [{ amount: 100, homeAmount: null, paidAt: new Date("2026-12-02T10:00:00Z") }] }),
      inv({ currency: "ZAR", total: 10000, status: "part_paid", payments: [
        { amount: 5000, homeAmount: 231.5, paidAt: new Date("2026-11-10T10:00:00Z") },  // what the bank showed
        { amount: 1000, homeAmount: null, paidAt: new Date("2026-11-12T10:00:00Z") },   // not known: 1000 at 0.05 = 50
      ] }),
    ], rates, "GBP", now);
    expect(t.received).toBeCloseTo(100 + 231.5 + 50, 6);
    expect(t.estimated.received).toBeCloseTo(50, 6);
    expect(t.byMonth).toEqual({ "2026-12": 100, "2026-11": 281.5 });
    expect(t.outstanding).toBeCloseTo(4000 * 0.04, 6);                                  // 4000 rand left at the newest rate
  });
  it("leaves out a currency with no kept rate and says which", () => {
    const t = summarise([inv({ total: 100 }), inv({ currency: "EUR", total: 500 })], rates, "GBP", now);
    expect(t.outstanding).toBe(100);
    expect(t.missing).toEqual(["EUR"]);
  });
  it("ignores void invoices, and treats one marked paid as owing nothing", () => {
    const t = summarise([inv({ total: 100, status: "void" }), inv({ total: 70, status: "paid" })], rates, "GBP", now);
    expect(t.outstanding).toBe(0);
    expect(t.received).toBe(0);
  });
  it("gives the same figures as before when everything is in home money", () => {
    const t = summarise([inv({ total: 100, dueDate: new Date("2026-11-01"), payments: [{ amount: 40, homeAmount: null, paidAt: now }] }), inv({ total: 30 })], [], "GBP", now);
    expect(t).toMatchObject({ received: 40, outstanding: 90, overdue: 60, overdueCount: 1, estimated: { received: 0, outstanding: 0, overdue: 0 }, foreign: [], missing: [] });
  });
});

describe("matching a bank line to an invoice in another currency", () => {
  const open = [
    { id: "z", number: "INV-2026-040", balance: 10000, currency: "ZAR", client: "Harare Logistics" },
    { id: "g", number: "INV-2026-041", balance: 150, currency: "GBP", client: "Acme Care" },
  ];
  const line = (text: string, amount: number) => ({ key: text, date: "02/12/2026", amount, text });
  const rateOf = (c: string) => (c === "ZAR" ? 0.04 : null);
  it("is certain when the number is quoted and the pounds are right for the balance at the rate", () => {
    expect(matchPayment(line("HARARE LOG INV-2026-040", 395.2), open, "GBP", rateOf)).toMatchObject({ sure: true, invoice: { id: "z" } });
  });
  it("only suggests when the number is quoted but the pounds are far off", () => {
    expect(matchPayment(line("INV-2026-040", 200), open, "GBP", rateOf)).toMatchObject({ sure: false, invoice: { id: "z" } });
  });
  it("only suggests when the number is quoted and no rate is kept", () => {
    expect(matchPayment(line("INV-2026-040", 400), open, "GBP")).toMatchObject({ sure: false, invoice: { id: "z" } });
  });
  it("suggests on the payer's name with the right pounds, and never on the name alone", () => {
    expect(matchPayment(line("HARARE LOGISTICS PVT", 401), open, "GBP", rateOf)).toMatchObject({ sure: false, invoice: { id: "z" } });
    expect(matchPayment(line("HARARE LOGISTICS PVT", 250), open, "GBP", rateOf)).toBeNull();
  });
  it("does not mistake the rand figure arriving in pounds for a match", () => {
    expect(matchPayment(line("HARARE LOGISTICS", 10000), open, "GBP", rateOf)).toBeNull();
  });
  it("leaves home invoices exactly as they were", () => {
    expect(matchPayment(line("INV-2026-041", 150), open, "GBP", rateOf)).toMatchObject({ sure: true, invoice: { id: "g" } });
    expect(matchPayment(line("ACME CARE", 150.01), open, "GBP", rateOf)).toBeNull();
  });
});
