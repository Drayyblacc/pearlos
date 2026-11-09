import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { Trash2 } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { ProjectForm } from "@/components/ProjectForm";
import { Board, NewTaskForm } from "@/components/TaskBits";
import { PageHead, Status } from "@/components/ui";
import { activePeople, clientOptions, taskSelect } from "@/lib/queries";
import { deleteProject } from "@/actions/crm";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("projects");
  const { id } = await params;
  const [p] = await db.select().from(t.projects).where(eq(t.projects.id, id));
  if (!p) notFound();
  const tasks = await db.select(taskSelect).from(t.tasks).leftJoin(t.users, eq(t.users.id, t.tasks.assigneeId))
    .leftJoin(t.projects, eq(t.projects.id, t.tasks.projectId)).where(eq(t.tasks.projectId, id)).orderBy(t.tasks.dueDate);
  return (
    <>
      <PageHead eyebrow="Project" title={p.name}>
        <Status value={p.status} />
        {user.role !== "MEMBER" && <form action={deleteProject}><input type="hidden" name="id" value={p.id} /><button className="btn danger sm"><Trash2 /> Delete</button></form>}
      </PageHead>
      <div className="card" style={{ marginBottom: 16 }}><NewTaskForm people={await activePeople()} projectId={p.id} meId={user.id} /></div>
      <Board tasks={tasks.map((x) => ({ ...x, project: null }))} />
      <details className="card" style={{ marginTop: 16 }}>
        <summary style={{ cursor: "pointer" }} className="h2">Project details</summary>
        <div style={{ marginTop: 16 }}><ProjectForm p={p} clients={await clientOptions()} /></div>
      </details>
    </>
  );
}
