import { describe, expect, it } from "vitest";
import { bankText, legalLine, longDate, nextNumber, periodText, sortCode } from "./invoicefmt";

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
