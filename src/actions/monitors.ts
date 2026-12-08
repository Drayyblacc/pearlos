"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { checkMonitor, importFrom20i } from "@/lib/monitoring";
import { deepCheck } from "@/lib/sitehealth";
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
  // the first full look happens straight away so the site's page is not empty
  const [saved] = await db.select().from(t.monitors).where(eq(t.monitors.id, m.id));
  await deepCheck(saved).catch(() => {});
  revalidatePath("/monitors");
}

/** Per site settings: the text that must be on the page, and what counts as slow. */
export async function saveMonitor(fd: FormData) {
  const user = await requireUser("monitors");
  const id = String(fd.get("id"));
  const [m] = await db.select().from(t.monitors).where(eq(t.monitors.id, id));
  if (!m) return;
  const slow = Math.max(0.5, Math.min(30, Number(fd.get("slow")) || 4));
  await db.update(t.monitors).set({ name: str(fd.get("name")) ?? m.name, keyword: str(fd.get("keyword"))?.slice(0, 120) ?? null, slowMs: Math.round(slow * 1000) }).where(eq(t.monitors.id, id));
  await logActivity({ userId: user.id, action: "update", entity: "monitor", entityId: id, summary: `${user.name} changed the monitoring settings for ${m.name}` });
  revalidatePath(`/monitors/${id}`);
}

/** Runs the full health and security check now. The look for exposed files is only included when asked for by name. */
export async function fullCheck(fd: FormData) {
  await requireUser("monitors");
  const id = String(fd.get("id"));
  const [m] = await db.select().from(t.monitors).where(eq(t.monitors.id, id));
  if (!m) return;
  await checkMonitor(m);
  const [fresh] = await db.select().from(t.monitors).where(eq(t.monitors.id, id));
  await deepCheck(fresh, { exposure: fd.get("exposure") === "1" }).catch(() => {});
  revalidatePath(`/monitors/${id}`);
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

/** Drafts last month's client reports now. They wait in Approvals; nothing is sent. */
export async function draftReportsNow() {
  const user = await requireUser("monitors");
  const { draftMonthlyReports } = await import("@/lib/reports");
  const said = await draftMonthlyReports();
  await logActivity({ userId: user.id, action: "create", entity: "report", summary: `${user.name} asked for last month's client reports: ${said}` });
  revalidatePath("/queue"); revalidatePath("/monitors");
}
