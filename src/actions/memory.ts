"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { str } from "@/lib/format";

export async function addMemory(fd: FormData) {
  const user = await requireUser("memory");
  const content = str(fd.get("content"));
  if (!content) return;
  const scope = fd.get("scope") === "PERSONAL" && user.role === "OWNER" ? "PERSONAL" : "BUSINESS";
  const tags = (str(fd.get("tags")) ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const [m] = await db.insert(t.memoryNotes).values({ content, scope, tags, userId: user.id }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "memory", entityId: m.id, summary: `${user.name} added a ${scope.toLowerCase()} memory note` });
  revalidatePath("/memory");
}

export async function deleteMemory(fd: FormData) {
  const user = await requireUser("memory");
  const id = String(fd.get("id"));
  const cond = user.role === "OWNER" ? eq(t.memoryNotes.id, id) : and(eq(t.memoryNotes.id, id), eq(t.memoryNotes.userId, user.id));
  const [m] = await db.delete(t.memoryNotes).where(cond).returning();
  if (m) await logActivity({ userId: user.id, action: "delete", entity: "memory", entityId: id, summary: `${user.name} deleted a memory note`, meta: { snapshot: m } });
  revalidatePath("/memory");
}
