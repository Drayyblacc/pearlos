import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { loadInvoice } from "@/lib/invoice";
import { InvoiceEditor } from "@/components/InvoiceEditor";
import { PageHead, dInput } from "@/components/ui";
import { clientOptions, projectOptions } from "@/lib/queries";

export default async function EditInvoice({ params }: { params: Promise<{ id: string }> }) {
  await requireUser("finance");
  const { id } = await params;
  const inv = await loadInvoice(id);
  if (!inv) notFound();
  const s = await getSettings();
  const { i } = inv;
  return (
    <>
      <PageHead eyebrow="Edit" title={i.number} />
      <div className="card">
        <InvoiceEditor clients={await clientOptions()} projects={await projectOptions()} currency={s.currency}
          initial={{ id: i.id, kind: i.kind, clientId: i.clientId, projectId: i.projectId, currency: i.currency, issueDate: dInput(i.issueDate), dueDate: dInput(i.dueDate), depositPercent: i.depositPercent, subject: i.subject, notes: i.notes, terms: i.terms,
            items: inv.items.map((x) => ({ description: x.description, detail: x.detail ?? "", period: x.period ?? "", quantity: x.quantity, unitPrice: x.unitPrice })) }} />
      </div>
    </>
  );
}
