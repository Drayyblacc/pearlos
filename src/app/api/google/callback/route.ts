import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { google } from "googleapis";
import { db, t } from "@/db";
import { currentUser } from "@/lib/auth";
import { oauthClient, sealToken } from "@/lib/google";
import { logActivity } from "@/lib/log";

export async function GET(req: Request) {
  const user = await currentUser();
  const app = process.env.APP_URL;
  if (!user) return NextResponse.redirect(`${app}/login`);
  const sp = new URL(req.url).searchParams;
  const jar = await cookies();
  if (!sp.get("code") || !sp.get("state") || sp.get("state") !== jar.get("g_state")?.value) return NextResponse.redirect(`${app}/inbox?error=google_state`);
  jar.delete("g_state");
  const auth = await oauthClient();
  const { tokens } = await auth.getToken(sp.get("code")!);
  auth.setCredentials(tokens);
  const me = await google.oauth2({ version: "v2", auth }).userinfo.get();
  const values = {
    userId: user.id, email: me.data.email ?? "unknown", accessToken: sealToken(tokens.access_token!),
    refreshToken: tokens.refresh_token ? sealToken(tokens.refresh_token) : null, expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
  };
  await db.insert(t.googleAccounts).values(values).onConflictDoUpdate({ target: t.googleAccounts.userId, set: values });
  await logActivity({ userId: user.id, action: "create", entity: "email", summary: `${user.name} connected Google account ${values.email}` });
  return NextResponse.redirect(`${app}/inbox`);
}
