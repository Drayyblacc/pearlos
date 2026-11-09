"use server";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";

export async function newConversation(fd: FormData) {
  const user = await requireUser("ai");
  // personal chats are for the owner only; team chats are always business and visible to the owner
  const scope = fd.get("scope") === "PERSONAL" && user.role === "OWNER" ? "PERSONAL" : "BUSINESS";
  const [c] = await db.insert(t.conversations).values({ userId: user.id, scope }).returning();
  redirect(`/chat/${c.id}`);
}

export async function deleteConversation(fd: FormData) {
  const user = await requireUser("ai");
  const id = String(fd.get("id"));
  // team chats stay on record so the owner can always review them; only the owner deletes chats
  if (user.role !== "OWNER") redirect(`/chat/${id}`);
  const [c] = await db.delete(t.conversations).where(and(eq(t.conversations.id, id), eq(t.conversations.userId, user.id))).returning();
  if (c) await logActivity({ userId: user.id, action: "delete", entity: "chat", entityId: id, summary: `${user.name} deleted chat "${c.title}"` });
  redirect("/chat");
}
