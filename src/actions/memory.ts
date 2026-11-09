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

export type ImportState = {
  stage: "start" | "review" | "done";
  error?: string; ok?: string; aiError?: string; model?: string;
  from?: string; scope?: "BUSINESS" | "PERSONAL";
  facts?: { text: string; keep: boolean; scope: "BUSINESS" | "PERSONAL"; note?: string }[];
  questions?: { q: string; why?: string }[];
};

/** Step 1: read what was pasted, let the assistant tidy it and ask its questions. Nothing is saved yet. */
export async function reviewMemoryImport(_: ImportState, fd: FormData): Promise<ImportState> {
  const user = await requireUser("memory");
  const { parseFacts, reviewFacts } = await import("@/lib/memoryImport");
  const scope = fd.get("scope") === "PERSONAL" && user.role === "OWNER" ? "PERSONAL" : "BUSINESS";
  const from = str(fd.get("from")) ?? "another assistant";
  const facts = parseFacts(String(fd.get("text") ?? "").slice(0, 300_000));
  if (!facts.length) return { stage: "start", error: "Nothing to import. Paste the memory text first, one fact per line works best.", from, scope };
  const r = await reviewFacts(facts, scope, from, user.name);
  return { stage: "review", from, scope, facts: r.facts, questions: r.questions, aiError: r.aiError, model: r.model };
}

/** Step 2: save the facts that were ticked, plus whatever the answers to the questions add. */
export async function saveMemoryImport(_: ImportState, fd: FormData): Promise<ImportState> {
  const user = await requireUser("memory");
  const { answersToFacts } = await import("@/lib/memoryImport");
  const owner = user.role === "OWNER";
  const from = str(fd.get("from")) ?? "another assistant";
  const fromTag = from.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "import";
  const mainScope = fd.get("scope") === "PERSONAL" && owner ? "PERSONAL" : "BUSINESS";
  const count = Number(fd.get("count") ?? 0);
  const picked: { content: string; scope: "BUSINESS" | "PERSONAL" }[] = [];
  for (let i = 0; i < Math.min(count, 1000); i++) {
    if (fd.get(`keep_${i}`) !== "on") continue;
    const content = str(fd.get(`text_${i}`));
    if (!content) continue;
    picked.push({ content: content.slice(0, 1000), scope: fd.get(`scope_${i}`) === "PERSONAL" && owner ? "PERSONAL" : "BUSINESS" });
  }
  const answers: { q: string; a: string }[] = [];
  for (let i = 0; i < 6; i++) { const q = str(fd.get(`q_${i}`)), a = str(fd.get(`a_${i}`)); if (q && a) answers.push({ q, a }); }
  for (const f of await answersToFacts(answers, mainScope, user.name)) picked.push({ content: f, scope: mainScope });

  // skip anything already in memory
  const existing = await db.select({ content: t.memoryNotes.content }).from(t.memoryNotes)
    .where(user.role === "OWNER" ? undefined : eq(t.memoryNotes.userId, user.id));
  const have = new Set(existing.map((e) => e.content.trim().toLowerCase()));
  const fresh = picked.filter((p) => { const k = p.content.trim().toLowerCase(); if (have.has(k)) return false; have.add(k); return true; });
  for (let i = 0; i < fresh.length; i += 200) {
    await db.insert(t.memoryNotes).values(fresh.slice(i, i + 200).map((p) => ({ content: p.content, scope: p.scope, tags: ["imported", fromTag], source: "import", userId: user.id })));
  }
  const personal = fresh.filter((p) => p.scope === "PERSONAL").length;
  await logActivity({ userId: user.id, action: "import", entity: "memory", summary: `${user.name} imported ${fresh.length} memory notes from ${from} (${fresh.length - personal} business, ${personal} personal)` });
  revalidatePath("/memory");
  const skipped = picked.length - fresh.length;
  return { stage: "done", ok: `Saved ${fresh.length} ${fresh.length === 1 ? "note" : "notes"} from ${from}: ${fresh.length - personal} business, ${personal} personal.${skipped ? ` ${skipped} already in memory, skipped.` : ""}`, from, scope: mainScope };
}
