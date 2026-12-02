import { resolveMx } from "node:dns/promises";

export type MailHost = "google" | "microsoft" | "20i" | "other";

/** Works out which company handles an address's mail from where its mail servers point. */
export function classifyMx(exchanges: string[]): MailHost {
  const all = exchanges.map((e) => e.toLowerCase().replace(/\.$/, ""));
  if (all.some((e) => /(^|\.)google\.com$|(^|\.)googlemail\.com$/.test(e))) return "google";
  if (all.some((e) => /(^|\.)outlook\.com$|(^|\.)office365\.com$|(^|\.)hotmail\.com$/.test(e))) return "microsoft";
  if (all.some((e) => /(^|\.)stackmail\.com$/.test(e))) return "20i";
  return "other";
}

/** Null when it cannot be looked up; the caller then simply tries the connection. */
export async function mailHostOf(domain: string): Promise<MailHost | null> {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return null;
  try {
    const records = await Promise.race([
      resolveMx(domain),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("slow")), 5000)),
    ]);
    return classifyMx(records.map((r) => r.exchange));
  } catch { return null; }
}

/** What to tell someone when the mail server refuses the email and password, in terms of what to do next. */
export function refusedSignIn(imapHost: string, serverSaid?: string): string {
  const h = imapHost.toLowerCase();
  const said = serverSaid?.trim() ? ` The server's own words: "${serverSaid.trim().slice(0, 160)}".` : "";
  if (/gmail\.com$|googlemail\.com$/.test(h)) {
    return `Gmail refused the sign in. Gmail does not accept your normal Google password here. Turn on 2 Step Verification in your Google account, create an app password at myaccount.google.com/apppasswords, and use those 16 letters as the password.${said}`;
  }
  if (/outlook\.|office365\.|hotmail\./.test(h)) {
    return `Microsoft refused the sign in. Microsoft no longer lets mailboxes be opened with a password, so Outlook and Microsoft 365 mailboxes cannot be connected here yet.${said}`;
  }
  if (/stackmail\.com$/.test(h)) {
    return `20i refused the sign in. Check three things. One: the username is the full email address. Two: the password is the mailbox's own password, the one that opens it at webmail.stackmail.com, not your 20i account password. Three: this mailbox really is hosted at 20i. If you read this address in Gmail or Outlook, it is not, and you need that provider instead.${said}`;
  }
  return `The mail server refused that email and password. Check the username is the full email address. Many providers also want an app password here instead of your normal one.${said}`;
}
