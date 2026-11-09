import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, t } from "@/db";

export const activePeople = () =>
  db.select({ id: t.users.id, name: t.users.name }).from(t.users).where(eq(t.users.active, true)).orderBy(asc(t.users.name));

export const clientOptions = () => db.select({ id: t.clients.id, name: t.clients.name }).from(t.clients).orderBy(asc(t.clients.name));

export const projectOptions = () => db.select({ id: t.projects.id, name: t.projects.name }).from(t.projects).orderBy(asc(t.projects.name));

export const taskSelect = {
  id: t.tasks.id, title: t.tasks.title, status: t.tasks.status, priority: t.tasks.priority, dueDate: t.tasks.dueDate,
  assignee: t.users.name, project: t.projects.name, personal: t.tasks.personal,
};
