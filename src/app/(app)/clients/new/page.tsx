import { requireUser } from "@/lib/auth";
import { ClientForm } from "@/components/ClientForm";
import { PageHead } from "@/components/ui";

export default async function NewClient() {
  await requireUser("clients");
  return (<><PageHead eyebrow="Clients" title="New client" /><div className="card"><ClientForm /></div></>);
}
