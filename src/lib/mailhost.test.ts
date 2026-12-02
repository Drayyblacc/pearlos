import { describe, expect, it } from "vitest";
import { classifyMx, refusedSignIn, secondAttempt, whatWasTried } from "./mailhost";

describe("which company handles an address's mail", () => {
  it("recognises Google, for Gmail and for a company's own domain on Google Workspace", () => {
    expect(classifyMx(["aspmx.l.google.com", "alt1.aspmx.l.google.com"])).toBe("google");
    expect(classifyMx(["smtp.google.com."])).toBe("google");
    expect(classifyMx(["ASPMX2.GOOGLEMAIL.COM"])).toBe("google");
  });
  it("recognises Microsoft", () => {
    expect(classifyMx(["example-co-uk.mail.protection.outlook.com"])).toBe("microsoft");
  });
  it("recognises 20i", () => {
    expect(classifyMx(["mx.stackmail.com"])).toBe("20i");
  });
  it("does not mistake look alike names", () => {
    expect(classifyMx(["mail.notgoogle.com", "mx.example.org"])).toBe("other");
    expect(classifyMx([])).toBe("other");
  });
});

describe("what to say when a sign in is refused", () => {
  it("points Gmail users to an app password", () => {
    expect(refusedSignIn("imap.gmail.com")).toMatch(/app password/);
  });
  it("is honest that Microsoft mailboxes cannot be connected", () => {
    expect(refusedSignIn("outlook.office365.com")).toMatch(/cannot be connected here yet/);
  });
  it("gives the three checks for 20i and repeats what the server said", () => {
    const text = refusedSignIn("imap.stackmail.com", "Authentication failed.");
    expect(text).toMatch(/full email address/);
    expect(text).toMatch(/Authentication failed\./);
  });
});

describe("the one corrected retry after a refusal", () => {
  it("removes a space pasted at the end of the password and keeps the username", () => {
    expect(secondAttempt("a@b.co.uk", "a@b.co.uk", "secret ")).toMatchObject({ username: "a@b.co.uk", password: "secret" });
  });
  it("falls back to the email address when the Username box held something else", () => {
    expect(secondAttempt("a@b.co.uk", "owner@elsewhere.com", "secret")).toMatchObject({ username: "a@b.co.uk", password: "secret" });
  });
  it("does not retry when there is nothing to correct, and leaves spaces inside a password alone", () => {
    expect(secondAttempt("a@b.co.uk", "A@B.co.uk", "sec ret")).toBeNull();
  });
});

describe("the account of what was sent", () => {
  it("gives the username, server and password length but never the password", () => {
    const text = whatWasTried("a@b.co.uk", "imap.stackmail.com", 993, "hunter2!");
    expect(text).toMatch(/a@b\.co\.uk/); expect(text).toMatch(/8 characters/); expect(text).not.toMatch(/hunter2/);
  });
});
