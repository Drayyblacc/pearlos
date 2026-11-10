"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { getSettings, saveSettings } from "@/lib/settings";
import { STAGES, ensureDeal } from "@/lib/sales";
import { queueOutreach, runProspecting } from "@/lib/prospecting";
import { str, toNum } from "@/lib/format";

export type SState = { ok?: string; error?: string } | undefined;

/* ---------------- pipeline ---------------- */
export async function addDeal(fd: FormData) {
  const user = await requireUser("sales");
  let clientId = str(fd.get("clientId"));
  if (!clientId) {
    const name = str(fd.get("newName"));
    if (!name) return;
    const [c] = await db.insert(t.clients).values({ name, email: str(fd.get("newEmail"))?.toLowerCase(), status: "lead", ownerId: user.id }).returning();
    clientId = c.id;
  }
  const [d] = await db.insert(t.deals).values({
    clientId, title: str(fd.get("title")) ?? "New deal", value: toNum(fd.get("value")), source: "manual", ownerId: user.id,
    stage: (STAGES as readonly string[]).includes(String(fd.get("stage"))) ? String(fd.get("stage")) : "lead", followUpDays: toNum(fd.get("followUpDays")) ?? 3,
  }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "deal", entityId: d.id, summary: `${user.name} added the deal ${d.title}` });
  revalidatePath("/pipeline");
}

export async function moveDeal(fd: FormData) {
  const user = await requireUser("sales");
  const id = String(fd.get("id")), stage = String(fd.get("stage"));
  if (!(STAGES as readonly string[]).includes(stage)) return;
  const [d] = await db.select().from(t.deals).where(eq(t.deals.id, id));
  if (!d) return;
  const closing = stage === "won" || stage === "lost";
  await db.update(t.deals).set({
    stage, ...(closing ? { closedAt: new Date(), nextFollowUpAt: null, lostReason: stage === "lost" ? str(fd.get("reason")) : null } : { closedAt: null }),
  }).where(eq(t.deals.id, id));
  if (stage === "won") await db.update(t.clients).set({ status: "active" }).where(eq(t.clients.id, d.clientId));
  await logActivity({ userId: user.id, action: "update", entity: "deal", entityId: id, summary: `${user.name} moved ${d.title} to ${stage}${stage === "lost" && fd.get("reason") ? ` (${fd.get("reason")})` : ""}` });
  revalidatePath("/pipeline");
}

export async function updateDeal(fd: FormData) {
  const user = await requireUser("sales");
  const id = String(fd.get("id"));
  const followUpDays = Math.max(1, Math.min(60, toNum(fd.get("followUpDays")) ?? 3));
  const pause = fd.get("pause") === "on";
  await db.update(t.deals).set({
    title: str(fd.get("title")) ?? undefined, value: toNum(fd.get("value")), followUpDays, notes: str(fd.get("notes")),
    ...(pause ? { nextFollowUpAt: null } : {}),
  }).where(eq(t.deals.id, id));
  await logActivity({ userId: user.id, action: "update", entity: "deal", entityId: id, summary: `${user.name} edited a deal${pause ? " and paused its follow-ups" : ""}` });
  revalidatePath("/pipeline");
}

/* ---------------- prospects ---------------- */
export async function saveProspecting(fd: FormData) {
  const user = await requireUser("sales");
  const s = await getSettings();
  const lines = (k: string) => String(fd.get(k) ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
  s.prospecting = { queries: lines("queries"), perRun: Math.max(1, Math.min(20, toNum(fd.get("perRun")) ?? 5)), offer: str(fd.get("offer")) ?? s.prospecting.offer, exclude: lines("exclude") };
  await saveSettings(s);
  await logActivity({ userId: user.id, action: "update", entity: "settings", summary: `${user.name} updated the prospecting searches` });
  revalidatePath("/prospects");
}

export async function prospectNow(_: SState, fd: FormData): Promise<SState> {
  await requireUser("sales");
  try {
    const r = await runProspecting(str(fd.get("query")) ?? undefined);
    revalidatePath("/prospects");
    if ("note" in r && r.note) return { error: r.note };
    return r.added ? { ok: `Found ${r.added}: ${r.names?.join(", ")}` } : { error: r.problems?.length ? r.problems.join("; ") : "No new businesses this time. Try another search." };
  } catch (e) { return { error: (e as Error).message }; }
}

export async function prospectAction(fd: FormData) {
  const user = await requireUser("sales");
  const id = String(fd.get("id")), act = String(fd.get("act"));
  const [p] = await db.select().from(t.prospects).where(eq(t.prospects.id, id));
  if (!p) return;
  if (act === "email") {
    const email = str(fd.get("email"));
    if (email) await db.update(t.prospects).set({ email: email.toLowerCase() }).where(eq(t.prospects.id, id));
    const item = await queueOutreach(id);
    await logActivity({ userId: user.id, action: "create", entity: "prospect", entityId: id, summary: `${user.name} drafted outreach to ${p.name}` });
    redirect(`/queue?id=${item.id}`);
  }
  if (act === "no") {
    await db.update(t.prospects).set({ status: "not_interested" }).where(eq(t.prospects.id, id));
    await logActivity({ userId: user.id, action: "update", entity: "prospect", entityId: id, summary: `${user.name} put ${p.name} on the do not contact list` });
  }
  if (act === "called") {
    await db.update(t.prospects).set({ status: "called", notes: [p.notes, `${new Date().toLocaleDateString("en-GB")}: ${str(fd.get("notes")) ?? "called"}`].filter(Boolean).join("\n") }).where(eq(t.prospects.id, id));
    await logActivity({ userId: user.id, action: "update", entity: "prospect", entityId: id, summary: `${user.name} called ${p.name}` });
  }
  if (act === "pipeline") {
    let clientId = p.clientId;
    if (!clientId) {
      const [c] = await db.insert(t.clients).values({ name: p.name, company: p.name, email: p.email, phone: p.phone, status: "lead", notes: `Found by prospecting: ${p.reason ?? ""}`.slice(0, 500), ownerId: user.id }).returning();
      clientId = c.id;
    }
    await ensureDeal(clientId, `Opportunity: ${p.name}`, "prospecting", "contacted");
    await db.update(t.prospects).set({ status: "converted", clientId }).where(eq(t.prospects.id, id));
    await logActivity({ userId: user.id, action: "create", entity: "deal", summary: `${user.name} moved ${p.name} into the pipeline` });
  }
  revalidatePath("/prospects");
}
