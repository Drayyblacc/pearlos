import "server-only";
import { getSecret } from "./secrets";
import { google } from "googleapis";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";

export const GOOGLE_SCOPES = [
  "openid", "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/calendar.events",
];

export const googleConfigured = async () => !!((await getSecret("GOOGLE_CLIENT_ID")) && (await getSecret("GOOGLE_CLIENT_SECRET")));

export async function oauthClient() {
  return new google.auth.OAuth2(await getSecret("GOOGLE_CLIENT_ID"), await getSecret("GOOGLE_CLIENT_SECRET"), `${process.env.APP_URL}/api/google/callback`);
}

/** Returns an authorised client for this user, refreshing and saving tokens as needed. */
export async function googleFor(userId: string) {
  const [acc] = await db.select().from(t.googleAccounts).where(eq(t.googleAccounts.userId, userId));
  if (!acc || !(await googleConfigured())) return null;
  const auth = await oauthClient();
  auth.setCredentials({ access_token: acc.accessToken, refresh_token: acc.refreshToken ?? undefined, expiry_date: acc.expiresAt?.getTime() });
  auth.on("tokens", async (tk) => {
    await db.update(t.googleAccounts).set({
      accessToken: tk.access_token ?? acc.accessToken,
      ...(tk.refresh_token ? { refreshToken: tk.refresh_token } : {}),
      ...(tk.expiry_date ? { expiresAt: new Date(tk.expiry_date) } : {}),
    }).where(eq(t.googleAccounts.userId, userId));
  });
  return { auth, email: acc.email, gmail: google.gmail({ version: "v1", auth }), calendar: google.calendar({ version: "v3", auth }) };
}
