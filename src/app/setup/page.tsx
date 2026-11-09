import { redirect } from "next/navigation";
import { Compass } from "lucide-react";
import { SetupForm } from "@/components/AuthForms";
import { ownerExists } from "@/actions/auth";
import { APP_NAME } from "@/lib/brand";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (await ownerExists()) redirect("/login");
  return (
    <div className="auth-wrap">
      <div className="card auth-card">
        <div className="brand"><div className="brand-mark"><Compass size={16} /></div><div className="brand-name">{APP_NAME}</div></div>
        <div className="eyebrow">First run</div>
        <h1 className="h1" style={{ fontSize: 28 }}>Create the owner account.</h1>
        <p className="sub" style={{ marginBottom: 20 }}>This account has full control: team, permissions, activity log and settings. It can only be created once.</p>
        <SetupForm />
      </div>
    </div>
  );
}
