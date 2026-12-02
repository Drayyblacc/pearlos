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

/** Thrown when the mail server itself says no to the username and password, as opposed to not being reachable. */
export class SignInRefused extends Error {}

/**
 * One corrected second attempt after a refusal, or null when there is nothing worth trying.
 * A space picked up at either end of a pasted password comes first; next a Username box holding something other than the email address.
 */
export function secondAttempt(email: string, username: string, password: string): { username: string; password: string; fixed: "space" | "user" } | null {
  if (password.trim() !== password && password.trim()) return { username, password: password.trim(), fixed: "space" };
  if (username.toLowerCase() !== email.toLowerCase()) return { username: email, password, fixed: "user" };
  return null;
}

/** States exactly what was sent, so a wrong username or a mangled password shows itself. Never includes the password. */
export function whatWasTried(username: string, host: string, port: number, password: string): string {
  const odd = /[^\x20-\x7e]/.test(password) ? " It contains a character outside the standard keyboard set, which some mail servers do not accept." : "";
  return ` What was sent: username "${username}", server ${host} port ${port}, a password of ${password.length} characters. If that count is not the length of your password, something added to it or cut it on the way in.${odd}`;
}

/** Google only sends people back to an https address, or to this same computer. A bare number address such as 100.x.x.x is refused. */
export function googleWillReturnTo(appUrl: string | undefined) {
  try {
    const u = new URL(appUrl ?? "");
    return u.hostname === "localhost" || u.hostname === "127.0.0.1" || (u.protocol === "https:" && !/^[\d.]+$|:/.test(u.hostname));
  } catch { return false; }
}
