"use server";
import { revalidatePath } from "next/cache";
import { askClientDelete, askClientEdit, needsApproval } from "@/lib/changes";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { visibleTasks } from "@/lib/visibility";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { str, toDate, toNum } from "@/lib/format";

/* ---------------- clients ---------------- */
export async function saveClient(fd: FormData) {
  const user = await requireUser("clients");
  const id = str(fd.get("id"));
  const data = {
    name: str(fd.get("name")) ?? "Unnamed",
    company: str(fd.get("company")),
    email: str(fd.get("email")),
    phone: str(fd.get("phone")),
    address: str(fd.get("address")),
    status: ["lead", "active", "past"].includes(String(fd.get("status"))) ? String(fd.get("status")) : "active",
    notes: str(fd.get("notes")),
  };
  if (id) {
    // anyone but the owner asks; nothing changes until the owner approves
    if (needsApproval(user)) { const held = await askClientEdit(user, id, data); redirect(`/clients/${id}${held ? "?held=1" : ""}`); }
    await db.update(t.clients).set(data).where(eq(t.clients.id, id));
    await logActivity({ userId: user.id, action: "update", entity: "client", entityId: id, summary: `${user.name} updated client ${data.name}` });
    revalidatePath(`/clients/${id}`);
    redirect(`/clients/${id}`);
  }
  const [c] = await db.insert(t.clients).values({ ...data, ownerId: user.id }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "client", entityId: c.id, summary: `${user.name} added client ${c.name}` });
  redirect(`/clients/${c.id}`);
}

export async function deleteClient(fd: FormData) {
  const user = await requireUser("clients");
  if (user.role === "MEMBER") throw new Error("Only owner or admin can delete clients.");
  const id = String(fd.get("id"));
  if (needsApproval(user)) { await askClientDelete(user, id); redirect(`/clients/${id}?held=1`); }
  const [c] = await db.delete(t.clients).where(eq(t.clients.id, id)).returning();
  await logActivity({ userId: user.id, action: "delete", entity: "client", entityId: id, summary: `${user.name} deleted client ${c?.name}`, meta: { snapshot: c } });
  redirect("/clients");
}

/* ---------------- projects ---------------- */
export async function saveProject(fd: FormData) {
  const user = await requireUser("projects");
  const id = str(fd.get("id"));
  const data = {
    name: str(fd.get("name")) ?? "Untitled project",
    description: str(fd.get("description")),
    status: str(fd.get("status")) ?? "active",
    budget: toNum(fd.get("budget")),
    dueDate: toDate(fd.get("dueDate")),
    clientId: str(fd.get("clientId")),
  };
  if (id) {
    await db.update(t.projects).set(data).where(eq(t.projects.id, id));
    await logActivity({ userId: user.id, action: "update", entity: "project", entityId: id, summary: `${user.name} updated project ${data.name}` });
    redirect(`/projects/${id}`);
  }
  const [p] = await db.insert(t.projects).values(data).returning();
  await logActivity({ userId: user.id, action: "create", entity: "project", entityId: p.id, summary: `${user.name} created project ${p.name}` });
  redirect(`/projects/${p.id}`);
}

export async function deleteProject(fd: FormData) {
  const user = await requireUser("projects");
  if (user.role === "MEMBER") throw new Error("Only owner or admin can delete projects.");
  const id = String(fd.get("id"));
  const [p] = await db.delete(t.projects).where(eq(t.projects.id, id)).returning();
  await logActivity({ userId: user.id, action: "delete", entity: "project", entityId: id, summary: `${user.name} deleted project ${p?.name}`, meta: { snapshot: p } });
  redirect("/projects");
}

/* ---------------- tasks ---------------- */
export async function createTask(fd: FormData) {
  const user = await requireUser("projects");
  const personal = fd.get("personal") === "on";
  const [task] = await db.insert(t.tasks).values({
    title: str(fd.get("title")) ?? "Untitled task",
    details: str(fd.get("details")),
    personal,
    // a personal task always belongs to its creator and never sits in a business project
    projectId: personal ? null : str(fd.get("projectId")),
    assigneeId: personal ? user.id : str(fd.get("assigneeId")) ?? user.id,
    priority: ["low", "normal", "high"].includes(String(fd.get("priority"))) ? String(fd.get("priority")) : "normal",
    dueDate: toDate(fd.get("dueDate")),
    creatorId: user.id,
  }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "task", entityId: task.id, summary: personal ? `${user.name} added a personal task` : `${user.name} created task "${task.title}"` });
  revalidatePath("/", "layout");
}

export async function setTaskStatus(fd: FormData) {
  const user = await requireUser("projects");
  const id = String(fd.get("id")), status = String(fd.get("status"));
  if (!["todo", "doing", "done"].includes(status)) return;
  const [task] = await db.update(t.tasks).set({ status }).where(and(eq(t.tasks.id, id), visibleTasks(user.id))).returning();
  if (!task) return;
  await logActivity({ userId: user.id, action: "update", entity: "task", entityId: id, summary: task.personal ? `${user.name} updated a personal task` : `${user.name} moved "${task.title}" to ${status}` });
  revalidatePath("/", "layout");
}

export async function deleteTask(fd: FormData) {
  const user = await requireUser("projects");
  const id = String(fd.get("id"));
  const [task] = await db.select().from(t.tasks).where(eq(t.tasks.id, id));
  if (!task || (task.personal && task.creatorId !== user.id)) return;
  if (user.role === "MEMBER" && task.creatorId !== user.id) throw new Error("Members can only delete tasks they created.");
  await db.delete(t.tasks).where(eq(t.tasks.id, id));
  await logActivity({ userId: user.id, action: "delete", entity: "task", entityId: id, summary: task.personal ? `${user.name} deleted a personal task` : `${user.name} deleted task "${task.title}"`, meta: task.personal ? undefined : { snapshot: task } });
  revalidatePath("/", "layout");
}
