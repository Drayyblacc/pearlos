import { describe, expect, it } from "vitest";
import { geminiPrice } from "./geminiprice";

describe("what a Gemini model costs", () => {
  it("charges the launch price for 3.8 Flash until the end of 2026, then double", () => {
    expect(geminiPrice("gemini-3.8-flash", new Date("2026-12-31T23:59:00Z"))).toEqual([0.75, 3.75]);
    expect(geminiPrice("gemini-3.8-flash", new Date("2027-01-01T00:00:00Z"))).toEqual([1.5, 7.5]);
    expect(geminiPrice("models/gemini-3.7-flash", new Date("2026-12-08T00:00:00Z"))).toEqual([0.75, 3.75]);
  });
  it("takes the longest name that fits, so a lite model is never priced as the full one", () => {
    expect(geminiPrice("gemini-2.5-flash-lite-preview-09-2025")).toEqual([0.1, 0.4]);
    expect(geminiPrice("gemini-2.5-flash")).toEqual([0.3, 2.5]);
    expect(geminiPrice("gemini-3.1-pro-preview")).toEqual([2, 12]);
  });
  it("gives no price for a model it does not know, so a cost is never made up", () => {
    expect(geminiPrice("gemini-9-ultra")).toBeNull();
    expect(geminiPrice("gemini-3.8-flash-lite")).toBeNull();
    expect(geminiPrice("gemini-3.5-flash-lite")).toBeNull();
    expect(geminiPrice("gemini-3.5-flash")).toEqual([1.5, 9]);
  });
});
