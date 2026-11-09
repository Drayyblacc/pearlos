import { requireUser } from "@/lib/auth";
import { ProjectForm } from "@/components/ProjectForm";
import { PageHead } from "@/components/ui";
import { clientOptions } from "@/lib/queries";

export default async function NewProject({ searchParams }: { searchParams: Promise<{ clientId?: string }> }) {
  await requireUser("projects");
  const { clientId } = await searchParams;
  return (<><PageHead eyebrow="Projects" title="New project" /><div className="card"><ProjectForm clients={await clientOptions()} clientId={clientId} /></div></>);
}
