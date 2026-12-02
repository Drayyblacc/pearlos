import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { InvoiceEditor } from "@/components/InvoiceEditor";
import { PageHead } from "@/components/ui";
import { clientOptions, projectOptions } from "@/lib/queries";

export default async function NewInvoice({ searchParams }: { searchParams: Promise<{ clientId?: string; kind?: string }> }) {
  await requireUser("finance");
  const { clientId, kind } = await searchParams;
  const s = await getSettings();
  return (
    <>
      <PageHead eyebrow="Finance" title={kind === "quote" ? "New quote" : "New invoice"} />
      <div className="card"><InvoiceEditor clients={await clientOptions()} projects={await projectOptions()} currency={s.currency} clientId={clientId} kind={kind} defaultTerms={kind === "quote" ? "" : s.company.invoiceTerms} /></div>
    </>
  );
}
