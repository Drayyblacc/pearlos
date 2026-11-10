import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomBytes } from "crypto";
import { currentUser } from "@/lib/auth";
import { GOOGLE_SCOPES, googleConfigured, oauthClient } from "@/lib/google";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${process.env.APP_URL}/login`);
  if (!(await googleConfigured())) return NextResponse.redirect(`${process.env.APP_URL}/inbox?error=google_not_configured`);
  const state = randomBytes(16).toString("hex");
  (await cookies()).set("g_state", state, { httpOnly: true, sameSite: "lax", secure: !!process.env.APP_URL?.startsWith("https"), maxAge: 600, path: "/" });
  const url = (await oauthClient()).generateAuthUrl({ access_type: "offline", prompt: "consent", scope: GOOGLE_SCOPES, state });
  return NextResponse.redirect(url);
}
