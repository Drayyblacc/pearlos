import { describe, expect, it } from "vitest";
import { doorHeaders, signDoor } from "./doorsign";

describe("signing a request to the client app", () => {
  it("reproduces the value written in the contract", () => {
    expect(signDoor("test-secret-not-for-production", 1765000000, "000102030405060708090a0b0c0d0e0f", '{"job":"ping","args":{}}')).toBe("5d4c6a13d8b548ea2d79f6a1e36069af1c6bac18fe2199582e740aecc9457f6e");
  });
  it("changes with any byte of the body, the time or the nonce", () => {
    const base = signDoor("s".repeat(32), 1, "aa", "{}");
    expect(signDoor("s".repeat(32), 1, "aa", "{ }")).not.toBe(base);
    expect(signDoor("s".repeat(32), 2, "aa", "{}")).not.toBe(base);
    expect(signDoor("s".repeat(32), 1, "ab", "{}")).not.toBe(base);
  });
  it("sends the time in seconds and a fresh nonce each time", () => {
    const a = doorHeaders("s".repeat(32), "{}", 1765000000999), b = doorHeaders("s".repeat(32), "{}", 1765000000999);
    expect(a["x-pearl-timestamp"]).toBe("1765000000");
    expect(a["x-pearl-nonce"]).toMatch(/^[0-9a-f]{32}$/);
    expect(a["x-pearl-nonce"]).not.toBe(b["x-pearl-nonce"]);
  });
});
