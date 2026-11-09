import { requireUser } from "@/lib/auth";
import { PageHead, Status } from "@/components/ui";
import { OwnPasswordForm } from "@/components/TeamForms";
import { MODULES } from "@/lib/permissions";

export default async function Account() {
  const user = await requireUser();
  return (
    <>
      <PageHead eyebrow="Account" title={user.name} sub={user.email}><Status value={user.role} /></PageHead>
      <div className="grid g2">
        <div className="card"><div className="card-head"><span className="h2">Password</span></div><OwnPasswordForm /></div>
        <div className="card"><div className="card-head"><span className="h2">Your access</span></div>
          <div className="row wrap">{user.role === "MEMBER" ? user.modules.map((m) => <span key={m} className="pill">{MODULES[m as keyof typeof MODULES] ?? m}</span>) : <span className="pill green">Everything</span>}</div>
          <p className="faint" style={{ marginTop: 12 }}>Actions in this workspace are recorded in an activity log the owner can review.</p>
        </div>
      </div>
    </>
  );
}
