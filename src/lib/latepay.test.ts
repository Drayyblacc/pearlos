import { describe, expect, it } from "vitest";
import { DEFAULT_BASE_RATES, baseRatesText, fixedSum, latePayment, readBaseRates } from "./latepay";

const d = (s: string) => new Date(`${s}T12:00:00Z`);

describe("the fixed sum", () => {
  it("steps at 1,000 and 10,000", () => {
    expect([999.99, 1000, 9999.99, 10000, 0].map(fixedSum)).toEqual([40, 70, 70, 100, 0]);
  });
});

describe("statutory interest", () => {
  it("matches the government's worked example: 1,000 at a 0.5 base rate is 85 a year", () => {
    const r = latePayment(1000, d("2026-01-01"), d("2026-02-20"), [{ from: "2026-01-01", base: 0.5 }])!;
    expect(r.days).toBe(50);                         // 2 January to 20 February
    expect(r.interest).toBeCloseTo((85 / 365) * 50, 2);
    expect(r.fixed).toBe(70);
  });
  it("starts the day after the due date, and is nothing on the due date itself", () => {
    expect(latePayment(500, d("2026-11-10"), d("2026-11-10"), DEFAULT_BASE_RATES)).toBeNull();
    expect(latePayment(500, d("2026-11-10"), d("2026-11-11"), DEFAULT_BASE_RATES)!.days).toBe(1);
  });
  it("is nothing when nothing is owed", () => { expect(latePayment(0, d("2026-01-01"), d("2026-06-01"), DEFAULT_BASE_RATES)).toBeNull(); });
  it("uses each half year's own rate when the debt runs across 1 July", () => {
    const rates = [{ from: "2026-01-01", base: 4 }, { from: "2026-07-01", base: 2 }];
    const r = latePayment(3650, d("2026-06-20"), d("2026-07-10"), rates)!;
    expect(r.periods.map((p) => [p.from, p.to, p.days, p.rate])).toEqual([["2026-06-21", "2026-06-30", 10, 12], ["2026-07-01", "2026-07-10", 10, 10]]);
    expect(r.interest).toBeCloseTo(10 * 1.2 + 10 * 1.0, 2);   // 3650 at 12% is 1.20 a day, at 10% is 1.00 a day
    expect(r.missing).toEqual([]);
  });
  it("uses the newest earlier rate for a half year not yet entered, and says which", () => {
    const r = latePayment(1000, d("2026-12-20"), d("2027-01-10"), [{ from: "2026-07-01", base: 3.75 }])!;
    expect(r.periods[1]).toMatchObject({ from: "2027-01-01", rate: 11.75 });
    expect(r.missing).toEqual(["2027-01-01"]);
  });
  it("gives no figure at all when no rate is known", () => { expect(latePayment(1000, d("2026-01-01"), d("2026-03-01"), [])).toBeNull(); });
  it("adds interest and the fixed sum", () => {
    const r = latePayment(250, d("2026-10-01"), d("2026-12-05"), DEFAULT_BASE_RATES)!;
    expect(r.days).toBe(65);
    expect(r.interest).toBeCloseTo(250 * 0.1175 * 65 / 365, 2);
    expect(r.total).toBeCloseTo(r.interest + 40, 2);
  });
});

describe("the rates box in Settings", () => {
  it("reads a line per half year and reports what it cannot read", () => {
    const { rates, bad } = readBaseRates("2026-07-01 3.75\n2027-01-01: 4%\n2027-03-01 4\nrubbish\n2027-01-01 5");
    expect(rates).toEqual([{ from: "2026-07-01", base: 3.75 }, { from: "2027-01-01", base: 4 }]);
    expect(bad).toEqual(["2027-03-01 4", "rubbish", "2027-01-01 5"]);
  });
  it("writes them back the same way", () => { expect(readBaseRates(baseRatesText(DEFAULT_BASE_RATES)).rates).toEqual(DEFAULT_BASE_RATES); });
});
