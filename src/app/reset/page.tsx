import type { Metadata } from "next";
import Link from "next/link";
import { ResetForm } from "@/components/AuthForms";
import { resetLinkValid } from "@/actions/reset";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";

export const dynamic = "force-dynamic";
// the link in the address bar is a key: it is never passed on to another site
export const metadata: Metadata = { referrer: "no-referrer", robots: { index: false } };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const token = (await searchParams).token ?? "";
  const ok = await resetLinkValid(token);
  return (
    <div className="auth-wrap">
      <div className="card auth-card">
        <div className="brand"><div><div className="brand-name">{APP_NAME}</div><div className="brand-sub">{APP_TAGLINE}</div></div></div>
        <h1 className="h1" style={{ fontSize: 28 }}>Choose a new password.</h1>
        {ok ? <ResetForm token={token} />
          : <><div className="flash">This link has been used or has run out of time.</div><p style={{ fontSize: 13 }}><Link href="/forgot">Ask for a new link</Link></p></>}
        <p style={{ marginTop: 16, fontSize: 13 }}><Link href="/login">Back to sign in</Link></p>
      </div>
    </div>
  );
}
