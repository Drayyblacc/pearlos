import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { PageHead } from "@/components/ui";
import { BankForm } from "@/components/FinanceTools";

export default async function Bank() {
  await requireUser("finance");
  return (
    <>
      <PageHead eyebrow="Money" title="Money in from the bank"><Link href="/finance" className="btn"><ArrowLeft /> Finance</Link></PageHead>
      <div className="card">
        <p className="muted" style={{ marginTop: 0 }}>In your bank, export the account&apos;s transactions as a CSV file and upload it here. Pearl OS finds the money that came in and matches each payment to an open invoice by the invoice number in the reference. A payment is only ticked for you when the number is quoted and the amount is exactly what is owed. The same statement can be uploaded again safely: a bank line is never recorded twice.</p>
        <BankForm />
      </div>
    </>
  );
}
