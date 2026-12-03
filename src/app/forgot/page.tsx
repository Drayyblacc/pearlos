import Link from "next/link";
import { ForgotForm } from "@/components/AuthForms";
import { resetByEmailReady } from "@/actions/reset";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";

export const dynamic = "force-dynamic";

export default async function ForgotPage() {
  const ready = await resetByEmailReady();
  return (
    <div className="auth-wrap">
      <div className="card auth-card">
        <div className="brand"><div><div className="brand-name">{APP_NAME}</div><div className="brand-sub">{APP_TAGLINE}</div></div></div>
        <h1 className="h1" style={{ fontSize: 28 }}>Forgot your password?</h1>
        {ready
          ? <><p className="sub" style={{ marginBottom: 20 }}>Enter the email you sign in with and a link to choose a new password is sent to it.</p><ForgotForm /></>
          : <p className="sub" style={{ marginBottom: 20 }}>Reset by email is not set up on this server yet, because no mailbox is connected to send the link from. Ask the owner to reset your password. The owner can reset any password on the server itself with the reset tool described in the README.</p>}
        <p style={{ marginTop: 16, fontSize: 13 }}><Link href="/login">Back to sign in</Link></p>
      </div>
    </div>
  );
}
