import { describe, expect, it } from "vitest";
import { anchorOf, bankDate, bankText, legalLine, longDate, matchPayment, nextNumber, nextPeriod, periodText, readStatement, sortCode } from "./invoicefmt";

describe("invoice numbers", () => {
  it("uses the house form", () => { expect(nextNumber("INV", 2026, [])).toBe("INV-2026-001"); });
  it("carries on from the highest used this year, in either spelling", () => {
    expect(nextNumber("INV", 2026, ["INV2026004", "INV-2026-031", "INV-2025-090", "QUO-2026-050"])).toBe("INV-2026-032");
  });
  it("can be told where to start, and never goes back over a used number", () => {
    expect(nextNumber("INV", 2026, [], 33)).toBe("INV-2026-033");
    expect(nextNumber("INV", 2026, ["INV-2026-040"], 33)).toBe("INV-2026-041");
  });
  it("tidies a prefix typed with a dash", () => { expect(nextNumber("inv-", 2027, [])).toBe("INV-2027-001"); });
});

describe("dates on the page", () => {
  it("writes the long form", () => { expect(longDate(new Date("2026-12-02T10:00:00Z"))).toBe("2 December 2026"); });
  it("gives a month as first day to the day before the next", () => {
    expect(periodText(new Date("2026-12-02T10:00:00Z"), "monthly")).toBe("2 Dec 2026 to 1 Jan 2027");
    expect(periodText(new Date("2026-12-02T10:00:00Z"), "yearly")).toBe("2 Dec 2026 to 1 Dec 2027");
  });
});

describe("company and bank lines", () => {
  it("sets out a sort code", () => { expect(sortCode("112233")).toBe("11-22-33"); expect(sortCode("11 22 33")).toBe("11-22-33"); expect(sortCode("n/a")).toBe("n/a"); });
  it("builds the legal line, saying plainly when there is no VAT registration", () => {
    expect(legalLine({ name: "Acme Ltd", address: "1 High Street\nLeeds LS1 1AA", vatNumber: "", number: "01234567", registeredIn: "England and Wales" }))
      .toBe("Acme Ltd, registered in England and Wales, company no. 01234567, 1 High Street, Leeds LS1 1AA. Not VAT registered.");
    expect(legalLine({ name: "Acme Ltd", address: "", vatNumber: "GB123", number: "", registeredIn: "" })).toBe("Acme Ltd. VAT no. GB123.");
  });
  it("writes bank details for an email from the same fields, falling back to the older free text", () => {
    expect(bankText({ name: "Acme Ltd", bankDetails: "old", bank: { payee: "", name: "Tide", sortCode: "112233", account: "00001111" } })).toBe("Account name: Acme Ltd\nBank: Tide\nSort code: 11-22-33\nAccount number: 00001111");
    expect(bankText({ name: "Acme Ltd", bankDetails: "Old free text", bank: { payee: "", name: "", sortCode: "", account: "" } })).toBe("Old free text");
  });
});

describe("when the next period starts", () => {
  const d = (s: string) => new Date(s + "T09:00:00Z"), day = (x: Date) => x.toISOString().slice(0, 10);
  it("keeps the same day each month", () => { expect(day(nextPeriod(d("2026-12-02"), "monthly"))).toBe("2027-01-02"); });
  it("keeps a month end plan at month end, through February", () => {
    expect(anchorOf(d("2026-11-30"))).toBe(31);
    const jan = nextPeriod(nextPeriod(d("2026-11-30"), "monthly", 31), "monthly", 31);
    expect(day(jan)).toBe("2027-01-31");
    const feb = nextPeriod(jan, "monthly", 31); expect(day(feb)).toBe("2027-02-28");
    expect(day(nextPeriod(feb, "monthly", 31))).toBe("2027-03-31");
  });
  it("a plan on the 30th comes back to the 30th after February", () => {
    const feb = nextPeriod(d("2027-01-30"), "monthly", 30); expect(day(feb)).toBe("2027-02-28"); expect(day(nextPeriod(feb, "monthly", 30))).toBe("2027-03-30");
  });
  it("moves a year at a time, and 29 February lands on the 28th", () => {
    expect(day(nextPeriod(d("2026-11-11"), "yearly"))).toBe("2027-11-11"); expect(day(nextPeriod(d("2028-02-29"), "yearly", 29))).toBe("2029-02-28");
  });
});

describe("reading a bank statement", () => {
  const tide = `Date,Timestamp,Transaction ID,Transaction description,Reference,Paid in,Paid out,Category\n02/12/2026,2026-12-02 09:14,TX1,"ACME CARE LTD",INV-2026-031,150.00,,Income\n02/12/2026,2026-12-02 10:00,TX2,20I LIMITED,hosting,,29.99,Bills\n03/12/2026,2026-12-03 08:00,TX3,"J SMITH, ACME",inv 2026 032,25.00,,Income`;
  it("returns only the money that came in, with its reference and the bank's own id", () => {
    const { lines } = readStatement(tide);
    expect(lines).toHaveLength(2); expect(lines[0]).toMatchObject({ key: "TX1", amount: 150, date: "02/12/2026" }); expect(lines[0].text).toContain("INV-2026-031"); expect(lines[1].text).toContain("J SMITH, ACME");
  });
  it("reads a statement with one signed amount column", () => {
    const { lines } = readStatement("Date,Description,Amount\n2026-12-02,PAYMENT INV-2026-040,+200.00\n2026-12-02,CARD PURCHASE,-12.50");
    expect(lines).toEqual([{ key: "2026-12-02|200.00|PAYMENT INV-2026-040", date: "2026-12-02", amount: 200, text: "PAYMENT INV-2026-040" }]);
  });
  it("says so when the file is not a statement", () => { expect(readStatement("Name,Colour\nA,B").problem).toMatch(/does not look like a bank statement/); expect(readStatement("").problem).toMatch(/no rows/); });
  it("reads dates day first", () => { expect(bankDate("02/12/2026")!.toISOString().slice(0, 10)).toBe("2026-12-02"); expect(bankDate("2026-12-02 09:14")!.toISOString().slice(0, 10)).toBe("2026-12-02"); expect(bankDate("soon")).toBeNull(); });
});

describe("matching a payment to an invoice", () => {
  const open = [
    { id: "a", number: "INV-2026-031", balance: 150, currency: "GBP", client: "Acme Care Ltd" },
    { id: "b", number: "INV-2026-032", balance: 25, currency: "GBP", client: "Bright Homes" },
    { id: "c", number: "INV-2026-033", balance: 150, currency: "GBP", client: "Northfield Motors" },
  ];
  const line = (text: string, amount: number) => ({ key: "k", date: "02/12/2026", amount, text });
  it("is certain when the number is quoted and the amount is the balance, however the number is typed", () => {
    expect(matchPayment(line("ACME CARE INV-2026-031", 150), open)).toMatchObject({ sure: true, invoice: { id: "a" } });
    expect(matchPayment(line("payment inv 2026 032", 25), open)).toMatchObject({ sure: true, invoice: { id: "b" } });
  });
  it("only suggests when the number is quoted but the amount is different", () => { expect(matchPayment(line("INV-2026-031", 100), open)).toMatchObject({ sure: false, invoice: { id: "a" } }); });
  it("only suggests on a name and exact amount with no number", () => { expect(matchPayment(line("NORTHFIELD MOTORS LTD", 150), open)).toMatchObject({ sure: false, invoice: { id: "c" } }); });
  it("leaves it unmatched when nothing points to one invoice", () => {
    expect(matchPayment(line("FASTER PAYMENT", 150), open)).toBeNull();
    expect(matchPayment(line("ACME CARE", 99), open)).toBeNull();
  });
});
