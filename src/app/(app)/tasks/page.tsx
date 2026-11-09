import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { visibleTasks } from "@/lib/visibility";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { Board, NewTaskForm } from "@/components/TaskBits";
import { PageHead } from "@/components/ui";
import { activePeople, projectOptions, taskSelect } from "@/lib/queries";

export default async function Tasks({ searchParams }: { searchParams: Promise<{ who?: string }> }) {
  const user = await requireUser("projects");
  const { who } = await searchParams;
  const all = who === "all";
  const tasks = await db.select(taskSelect).from(t.tasks).leftJoin(t.users, eq(t.users.id, t.tasks.assigneeId))
    .leftJoin(t.projects, eq(t.projects.id, t.tasks.projectId))
    .where(all ? visibleTasks(user.id) : and(eq(t.tasks.assigneeId, user.id), visibleTasks(user.id))).orderBy(t.tasks.dueDate);
  return (
    <>
      <PageHead eyebrow="Work" title={all ? "All tasks" : "My tasks"}>
        <div className="seg"><Link href="/tasks" className={all ? "" : "on"}>Mine</Link><Link href="/tasks?who=all" className={all ? "on" : ""}>Everyone</Link></div>
      </PageHead>
      <div className="card" style={{ marginBottom: 16 }}><NewTaskForm people={await activePeople()} projects={await projectOptions()} meId={user.id} /></div>
      <Board tasks={tasks} />
    </>
  );
}
