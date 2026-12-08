import { describe, expect, it } from "vitest";
import { failureWords, outcome, shouldPropose, whyNot } from "./ddrules";

const inv = { kind: "invoice", status: "sent", currency: "GBP", balance: 120, clientId: "c1", planId: "p1" };
const on = { status: "active" };

describe("when an invoice can be collected by Direct Debit", () => {
  it("can be when it is sent, owed, in pounds, and the Direct Debit is active", () => expect(whyNot(inv, on, [])).toBeNull());
  it("says why not in each other case", () => {
    expect(whyNot({ ...inv, status: "draft" }, on, [])).toMatch(/not been sent/);
    expect(whyNot({ ...inv, status: "paid" }, on, [])).toMatch(/Nothing is owed/);
    expect(whyNot({ ...inv, balance: 0 }, on, [])).toMatch(/Nothing is owed/);
    expect(whyNot({ ...inv, status: "void" }, on, [])).toMatch(/void/);
    expect(whyNot({ ...inv, kind: "quote" }, on, [])).toMatch(/quote/);
    expect(whyNot({ ...inv, currency: "USD" }, on, [])).toMatch(/pounds only/);
    expect(whyNot({ ...inv, balance: 0.5 }, on, [])).toMatch(/too small/);
    expect(whyNot(inv, null, [])).toMatch(/not set up/);
    expect(whyNot(inv, { status: "invited" }, [])).toMatch(/not finished/);
    expect(whyNot(inv, { status: "failed" }, [])).toMatch(/no longer active/);
    expect(whyNot(inv, { status: "ended" }, [])).toMatch(/no longer active/);
  });
  it("never allows two collections of one invoice at the same time", () => {
    expect(whyNot(inv, on, [{ status: "processing" }])).toMatch(/already with the bank/);
    expect(whyNot(inv, on, [{ status: "waiting" }])).toMatch(/already waiting/);
    expect(whyNot(inv, on, [{ status: "failed" }, { status: "skipped" }])).toBeNull();
  });
});

describe("what Pearl OS puts forward by itself", () => {
  it("a care plan invoice, once", () => {
    expect(shouldPropose(inv, on, [])).toBe(true);
    expect(shouldPropose({ ...inv, planId: null }, on, [])).toBe(false);
  });
  it("never again after a failure or a skip: the next try is a person's decision", () => {
    expect(shouldPropose(inv, on, [{ status: "failed" }])).toBe(false);
    expect(shouldPropose(inv, on, [{ status: "skipped" }])).toBe(false);
    expect(shouldPropose(inv, on, [{ status: "paid" }])).toBe(false);
  });
  it("never when it could not be collected anyway", () => {
    expect(shouldPropose({ ...inv, status: "draft" }, on, [])).toBe(false);
    expect(shouldPropose(inv, { status: "invited" }, [])).toBe(false);
  });
});

describe("reading what the bank said", () => {
  it("only succeeded counts as paid", () => {
    expect(outcome("succeeded")).toBe("paid");
    expect(outcome("processing")).toBe("processing");
    expect(outcome("requires_payment_method")).toBe("failed");
    expect(outcome("canceled")).toBe("failed");
    expect(outcome("something_new")).toBe("processing");
  });
  it("puts a refusal in plain words and knows when the Direct Debit itself is over", () => {
    expect(failureWords("insufficient_funds", "")).toEqual({ why: expect.stringMatching(/not enough money/), ends: false });
    expect(failureWords("debit_not_authorized", "").ends).toBe(true);
    expect(failureWords("account_closed", "").ends).toBe(true);
    expect(failureWords("odd_code", "The bank said no.").why).toBe("The bank refused: The bank said no.");
    expect(failureWords("", "").why).toMatch(/gave no reason/);
  });
});
