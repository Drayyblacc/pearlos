import { redirect } from "next/navigation";
import { LoginForm } from "@/components/AuthForms";
import { ownerExists } from "@/actions/auth";
import { currentUser } from "@/lib/auth";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reset?: string }> }) {
  const done = (await searchParams).reset === "1";
  if (!(await ownerExists())) redirect("/setup");
  if (await currentUser()) redirect("/");
  return (
    <div className="auth-wrap">
      <div className="card auth-card">
        <div className="brand"><div><div className="brand-name">{APP_NAME}</div><div className="brand-sub">{APP_TAGLINE}</div></div></div>
        <h1 className="h1" style={{ fontSize: 28 }}>Welcome back.</h1>
        <p className="sub" style={{ marginBottom: 20 }}>Sign in to continue.</p>
        {done && <div className="flash ok">Your password is changed. Sign in with the new one.</div>}
        <LoginForm />
      </div>
    </div>
  );
}
