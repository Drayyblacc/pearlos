import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomBytes } from "crypto";
import { currentUser } from "@/lib/auth";
import { getSecret } from "@/lib/secrets";
import { GOOGLE_SCOPES, googleConfigured, googleEndpoints, googleRedirect, googleRedirectUsable } from "@/lib/google";

/** Sends the person to Google to approve access. They come back to /api/google/callback. */
export async function GET() {
  const user = await currentUser();
  const app = process.env.APP_URL;
  if (!user) return NextResponse.redirect(`${app}/login`);
  if (!(await googleConfigured())) return NextResponse.redirect(`${app}/inbox/accounts?google=setup`);
  if (!googleRedirectUsable()) return NextResponse.redirect(`${app}/inbox/accounts?google=address`);
  const state = randomBytes(16).toString("hex");
  (await cookies()).set("g_state", state, { httpOnly: true, sameSite: "lax", secure: !!app?.startsWith("https"), maxAge: 600, path: "/" });
  const url = new URL(googleEndpoints().auth);
  url.search = new URLSearchParams({
    client_id: (await getSecret("GOOGLE_CLIENT_ID")) ?? "", redirect_uri: googleRedirect(), response_type: "code", scope: GOOGLE_SCOPES.join(" "),
    // offline with consent makes Google hand over the long lived token every time, so a mailbox can be connected again cleanly
    access_type: "offline", prompt: "consent", state,
  }).toString();
  return NextResponse.redirect(url);
}
