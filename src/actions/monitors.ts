"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { checkMonitor, importFrom20i } from "@/lib/monitoring";
import { str } from "@/lib/format";

export async function addMonitor(fd: FormData) {
  const user = await requireUser("monitors");
  let url = str(fd.get("url"));
  if (!url) return;
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  try { new URL(url); } catch { return; }
  const [m] = await db.insert(t.monitors).values({ url, name: str(fd.get("name")) ?? new URL(url).hostname, clientId: str(fd.get("clientId")), isPublic: fd.get("isPublic") === "on" }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "monitor", entityId: m.id, summary: `${user.name} started monitoring ${m.url}` });
  await checkMonitor(m);
  revalidatePath("/monitors");
}

export async function monitorAction(fd: FormData) {
  const user = await requireUser("monitors");
  const id = String(fd.get("id")), act = String(fd.get("act"));
  const [m] = await db.select().from(t.monitors).where(eq(t.monitors.id, id));
  if (!m) return;
  if (act === "check") await checkMonitor(m);
  if (act === "toggle") await db.update(t.monitors).set({ enabled: !m.enabled }).where(eq(t.monitors.id, id));
  if (act === "public") await db.update(t.monitors).set({ isPublic: !m.isPublic }).where(eq(t.monitors.id, id));
  if (act === "delete") {
    await db.delete(t.monitors).where(eq(t.monitors.id, id));
    await logActivity({ userId: user.id, action: "delete", entity: "monitor", entityId: id, summary: `${user.name} stopped monitoring ${m.url}` });
  }
  revalidatePath("/monitors");
}

export async function import20i(): Promise<{ ok?: string; error?: string }> {
  const user = await requireUser("monitors");
  try {
    const n = await importFrom20i();
    await logActivity({ userId: user.id, action: "create", entity: "monitor", summary: `${user.name} imported ${n} sites from 20i into monitoring` });
    revalidatePath("/monitors");
    return { ok: `${n} sites added from 20i.` };
  } catch (e) { return { error: (e as Error).message }; }
}
