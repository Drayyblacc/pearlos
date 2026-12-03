import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { PageHead } from "@/components/ui";
import { ImportPlansForm } from "@/components/FinanceTools";

export default async function ImportPlans() {
  await requireUser("finance");
  const sample = "Acme Care Ltd, Jo Smith, jo@acme.example, Annual hosting and support, 135, GBP, yearly, 14/11/2027\nAcme Care Ltd, Jo Smith, jo@acme.example, Website maintenance, 25, GBP, monthly, 02/01/2027, 7\nBright Salon, , hello@bright.example, Hosting, 10, GBP, monthly, 31/12/2026";
  return (
    <>
      <PageHead eyebrow="Money" title="Load many plans"><Link href="/finance" className="btn"><ArrowLeft /> Finance</Link></PageHead>
      <div className="card">
        <p className="muted" style={{ marginTop: 0 }}>For moving your existing hosting, care plan and maintenance clients in at once. Each plan raises its own invoice when its date comes, in the house design, and the email waits in Approvals. Nothing is saved until you press Load.</p>
        <ImportPlansForm sample={sample} />
      </div>
    </>
  );
}
