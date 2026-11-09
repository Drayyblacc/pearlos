"use server";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { revalidatePath } from "next/cache";
import { canShareChat } from "@/lib/chataccess";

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

/** Share a business chat with colleagues, or take access away. Only the person who started it, or the owner, can do this. */
export async function setChatSharing(fd: FormData) {
  const user = await requireUser("ai");
  const id = String(fd.get("id"));
  const [c] = await db.select().from(t.conversations).where(eq(t.conversations.id, id));
  if (!c || !canShareChat(user, c)) return;
  const all = await db.select({ id: t.users.id, name: t.users.name, role: t.users.role }).from(t.users);
  const valid = new Map(all.filter((u) => u.id !== c.userId && u.role !== "OWNER").map((u) => [u.id, u.name]));
  const next = fd.getAll("member").map(String).filter((m) => valid.has(m));
  await db.update(t.conversations).set({ sharedWith: next }).where(eq(t.conversations.id, id));
  const added = next.filter((m) => !c.sharedWith.includes(m)).map((m) => valid.get(m));
  const removed = c.sharedWith.filter((m) => !next.includes(m)).map((m) => valid.get(m) ?? "a former member");
  if (added.length || removed.length) {
    await logActivity({ userId: user.id, action: "share", entity: "chat", entityId: id,
      summary: `${user.name} ${[added.length ? `shared "${c.title}" with ${added.join(", ")}` : "", removed.length ? `removed ${removed.join(", ")} from "${c.title}"` : ""].filter(Boolean).join(" and ")}` });
  }
  revalidatePath(`/chat/${id}`);
}
