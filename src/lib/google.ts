import "server-only";
import { getSecret } from "./secrets";
import { decrypt, encrypt } from "./crypto";
import { google } from "googleapis";
import { googleWillReturnTo } from "./mailhost";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";

// mail.google.com is the one permission Google accepts for opening a mailbox the way every other mailbox here is opened (IMAP and SMTP)
export const GOOGLE_SCOPES = [
  "openid", "email",
  "https://mail.google.com/",
  "https://www.googleapis.com/auth/calendar.events",
];

/** Where Google's sign in lives. PEARL_GOOGLE_BASE swaps in a stand in for tests only. */
export function googleEndpoints() {
  const b = process.env.PEARL_GOOGLE_BASE;
  return b
    ? { auth: `${b}/auth`, token: `${b}/token`, userinfo: `${b}/userinfo` }
    : { auth: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", userinfo: "https://openidconnect.googleapis.com/v1/userinfo" };
}

/** Gmail's mail servers. PEARL_GMAIL_HOSTS (host:imapPort:smtpPort) swaps in a stand in for tests only. */
export function gmailServers() {
  const [h, i, o] = (process.env.PEARL_GMAIL_HOSTS ?? "").split(":");
  return h ? { imapHost: h, imapPort: Number(i), smtpHost: h, smtpPort: Number(o) } : { imapHost: "imap.gmail.com", imapPort: 993, smtpHost: "smtp.gmail.com", smtpPort: 465 };
}

export const googleRedirect = () => `${process.env.APP_URL}/api/google/callback`;

export const googleRedirectUsable = () => googleWillReturnTo(process.env.APP_URL);

type TokenReply = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };

async function tokenCall(params: Record<string, string>): Promise<TokenReply> {
  const r = await fetch(googleEndpoints().token, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(15000), cache: "no-store",
    body: new URLSearchParams({ client_id: (await getSecret("GOOGLE_CLIENT_ID")) ?? "", client_secret: (await getSecret("GOOGLE_CLIENT_SECRET")) ?? "", ...params }),
  });
  return (await r.json().catch(() => ({ error: `Google answered ${r.status}` }))) as TokenReply;
}

/** Swaps the one time code Google sends back for the tokens, and reads which address signed in. */
export async function googleExchange(code: string) {
  const tk = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: googleRedirect() });
  if (!tk.access_token) throw new Error(tk.error_description || tk.error || "Google did not return a token");
  const me = await fetch(googleEndpoints().userinfo, { headers: { authorization: `Bearer ${tk.access_token}` }, signal: AbortSignal.timeout(15000), cache: "no-store" });
  const email = ((await me.json().catch(() => ({}))) as { email?: string }).email;
  if (!email) throw new Error("Google did not say which address signed in");
  return { email: email.toLowerCase(), accessToken: tk.access_token, refreshToken: tk.refresh_token ?? null, expiresAt: new Date(Date.now() + (tk.expires_in ?? 3600) * 1000) };
}

const live = new Map<string, { token: string; until: number }>();

/** A current sign in token for a Google mailbox, renewed from its long lived one when the last has under a minute left. */
export async function googleAccessToken(key: string, refreshToken: string) {
  const have = live.get(key);
  if (have && have.until - Date.now() > 60_000) return have.token;
  const tk = await tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken });
  if (!tk.access_token) {
    live.delete(key);
    throw new Error(tk.error === "invalid_grant"
      ? "Google has ended this mailbox's sign in. Open Mailboxes and press Continue with Google to connect it again."
      : `Google would not renew the sign in: ${tk.error_description || tk.error || "no reason given"}`);
  }
  live.set(key, { token: tk.access_token, until: Date.now() + (tk.expires_in ?? 3600) * 1000 });
  return tk.access_token;
}
export const forgetGoogleToken = (key: string) => live.delete(key);

/** Google tokens are stored encrypted. Tokens saved before this was added are plain text and still open. */
export const sealToken = (v: string) => `enc:${encrypt(v)}`;
export const openToken = (v: string) => (v.startsWith("enc:") ? decrypt(v.slice(4)) : v);

export const googleConfigured = async () => !!((await getSecret("GOOGLE_CLIENT_ID")) && (await getSecret("GOOGLE_CLIENT_SECRET")));

export async function oauthClient() {
  return new google.auth.OAuth2(await getSecret("GOOGLE_CLIENT_ID"), await getSecret("GOOGLE_CLIENT_SECRET"), googleRedirect());
}

/** Returns an authorised client for this user, refreshing and saving tokens as needed. */
export async function googleFor(userId: string) {
  const [acc] = await db.select().from(t.googleAccounts).where(eq(t.googleAccounts.userId, userId));
  if (!acc || !(await googleConfigured())) return null;
  const auth = await oauthClient();
  auth.setCredentials({ access_token: openToken(acc.accessToken), refresh_token: acc.refreshToken ? openToken(acc.refreshToken) : undefined, expiry_date: acc.expiresAt?.getTime() });
  auth.on("tokens", async (tk) => {
    await db.update(t.googleAccounts).set({
      ...(tk.access_token ? { accessToken: sealToken(tk.access_token) } : {}),
      ...(tk.refresh_token ? { refreshToken: sealToken(tk.refresh_token) } : {}),
      ...(tk.expiry_date ? { expiresAt: new Date(tk.expiry_date) } : {}),
    }).where(eq(t.googleAccounts.userId, userId));
  });
  return { auth, email: acc.email, calendar: google.calendar({ version: "v3", auth }) };
}
