import { describe, expect, it } from "vitest";
import { classifyMx, refusedSignIn } from "./mailhost";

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
