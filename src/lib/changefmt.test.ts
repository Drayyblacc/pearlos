import { describe, expect, it } from "vitest";
import { CLIENT_FIELDS, changedOnly, conflicts, diff } from "./changefmt";

describe("what a requested change would do", () => {
  const before = { name: "Ann Reed", company: "Acme", email: "ann@acme.example", phone: null, status: "active", notes: "" };
  it("lists only the fields that differ, treating empty and missing as the same", () => {
    expect(diff(before, { ...before, email: "accounts@acme.example", phone: "", notes: null }, CLIENT_FIELDS)).toEqual([{ field: "email", label: "Email", from: "ann@acme.example", to: "accounts@acme.example" }]);
  });
  it("keeps only the changed fields with the request", () => {
    expect(changedOnly(before, { ...before, phone: "0113 496 0000", status: "past" }, CLIENT_FIELDS)).toEqual({ before: { phone: null, status: "active" }, after: { phone: "0113 496 0000", status: "past" } });
  });
  it("shows yes and no for switches and empty for nothing", () => {
    expect(diff({ active: false, amount: 49 }, { active: true, amount: 49 }, ["active", "amount"])).toEqual([{ field: "active", label: "Switched on", from: "no", to: "yes" }]);
    expect(diff({ phone: null }, { phone: "1" }, ["phone"])[0].from).toBe("empty");
  });
});

describe("approving a request made against older details", () => {
  it("is fine when nothing it touches has moved", () => { expect(conflicts({ email: "a@x", phone: "9" }, { email: "a@x" }, { email: "b@x" })).toEqual([]); });
  it("is refused when someone else has since changed the same field", () => { expect(conflicts({ email: "c@x" }, { email: "a@x" }, { email: "b@x" })).toEqual(["Email"]); });
  it("is fine when the field already holds what was asked for", () => { expect(conflicts({ email: "b@x" }, { email: "a@x" }, { email: "b@x" })).toEqual([]); });
});
