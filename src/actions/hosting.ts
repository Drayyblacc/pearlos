"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { requestMalwareScan } from "@/lib/twentyi";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { approveChange, KINDS, malwarePlan, propose, triageMalware } from "@/lib/maintenance";
import { ftpPath } from "@/lib/malwarefix";
import type { Finding } from "@/lib/malwarefix";

/** Asks 20i to scan a package for malware again. Nothing on the site is changed. */
export async function malwareScan(_: unknown, fd: FormData): Promise<{ ok?: string; error?: string }> {
  const user = await requireUser("hosting");
  const id = String(fd.get("id")), name = String(fd.get("name") ?? id);
  try {
    await requestMalwareScan(id);
    await logActivity({ userId: user.id, action: "scan", entity: "hosting", entityId: id, summary: `${user.name} asked 20i for a new malware scan of ${name}` });
    revalidatePath(`/hosting/${id}`);
    return { ok: "20i has been asked for a new scan. Results usually appear within a few minutes: press Refresh from 20i." };
  } catch (e) { return { error: (e as Error).message }; }
}

export type TriageState = {
  error?: string; scanned?: string | null; clean?: boolean; proposed?: string[]; waiting?: number;
  canDo?: Finding[]; byHand?: Finding[]; check?: Finding[]; doors?: string[]; admins?: number;
} | undefined;

/**
 * Works out what the newest malware scan flagged and proposes the safe fixes. It changes nothing on the site:
 * each proposal waits under Hosting, Maintenance for the owner, and a backup is taken before it runs.
 */
export async function malwareTriage(_: TriageState, fd: FormData): Promise<TriageState> {
  const user = await requireUser("hosting");
  const id = String(fd.get("id")), name = String(fd.get("name") ?? id);
  try {
    const r = await triageMalware(id, user.name);
    if (!r.plan) return { error: "20i has no malware scan for this site yet. Start a new scan first." };
    await logActivity({ userId: user.id, action: "scan", entity: "hosting", entityId: id, summary: `${user.name} asked Pearl OS to work out the malware findings on ${name}: ${r.plan.findings.length} flagged, ${r.proposed.length} fixes proposed` });
    revalidatePath(`/hosting/${id}`); revalidatePath("/hosting/maintenance");
    return {
      scanned: r.scanned ? r.scanned.toISOString() : null, clean: r.plan.findings.length === 0, proposed: r.proposed, waiting: r.waiting,
      canDo: [...r.plan.coreRepair, ...r.plan.pluginsOff.flatMap((p) => p.files)], byHand: r.plan.byHand, check: r.plan.check, doors: r.doors, admins: r.admins,
    };
  } catch (e) { return { error: (e as Error).message }; }
}

type Said = { ok?: string; error?: string } | undefined;

/**
 * Asks for one flagged file to be moved into quarantine. The path is checked against the newest scan here, so only a
 * file 20i has flagged, and that the site can run without, can ever be moved. When the owner asks, the click is the
 * approval: the file is kept and can be put back, so no backup is needed. Anyone else's request waits for the owner.
 */
export async function quarantineAsk(_: Said, fd: FormData): Promise<Said> {
  const user = await requireUser("hosting");
  const id = String(fd.get("id")), path = String(fd.get("path") ?? "");
  try {
    const r = await malwarePlan(id);
    const f = r?.plan.findings.find((x) => x.path === path && x.quarantine);
    const at = f ? ftpPath(f.path) : null;
    if (!r || !f || !at) return { error: "That file is not one the newest scan flags as safe to move. Press the button above to read the scan again." };
    const row = await propose({ packageId: r.pid, site: r.site, kind: "quarantine_file", key: `q:${r.stamp}:${at}`, keepOthers: true, risk: "low", proposedBy: user.name, params: { path: at, signature: f.signature, malware: true },
      title: `Move ${f.file} into quarantine`, detail: `Flagged by 20i's malware scan${f.signature ? ` as ${f.signature}` : ""}. ${f.what} The file is moved out of the website into a quarantine folder that cannot be opened from the web. It is not deleted and can be put back. If the site stops working without it, it is put back at once.` });
    if (!row) return { ok: "Already asked for. Look under Hosting, Maintenance." };
    await logActivity({ userId: user.id, action: "propose", entity: "hosting", entityId: r.pid, summary: `${user.name} asked for: ${row.title} on ${r.site}` });
    revalidatePath("/hosting/maintenance");
    if (user.role !== "OWNER") return { ok: "Sent to the owner for approval." };
    await approveChange(row.id, user);
    return { ok: "Being moved now. Refresh in a few seconds to see it under Quarantine." };
  } catch (e) { return { error: (e as Error).message }; }
}

/** Puts a quarantined file back, or removes it for good. Owner only: one changes a live site and the other cannot be undone. */
export async function quarantineAct(_: Said, fd: FormData): Promise<Said> {
  const user = await requireUser("hosting");
  if (user.role !== "OWNER") return { error: "Only the owner can put a file back or remove it for good." };
  const what = String(fd.get("do")), kind = what === "remove" ? "quarantine_remove" : what === "restore" ? "quarantine_restore" : "";
  if (!kind) return { error: "That is not something that can be asked for here." };
  if (kind === "quarantine_remove" && fd.get("confirm") !== "on") return { error: "Tick the box first: removing a file for good cannot be undone." };
  try {
    const [q] = await db.select().from(t.quarantine).where(and(eq(t.quarantine.id, String(fd.get("quarantineId"))), eq(t.quarantine.status, "held")));
    if (!q) return { error: "That file is not in quarantine any more." };
    const title = kind === "quarantine_remove" ? `Remove ${q.path} from quarantine for good` : `Put ${q.path} back where it was`;
    const [row] = await db.insert(t.siteChanges).values({ packageId: q.packageId, site: q.site, kind, title, detail: kind === "quarantine_remove" ? "Deletes the quarantined copy. This cannot be undone." : "Moves the file from quarantine back to where it was on the site.", params: { quarantineId: q.id, key: `${what}:${q.id}` }, risk: kind === "quarantine_remove" ? "medium" : "low", needsBackup: KINDS[kind].backup, proposedBy: user.name }).returning();
    await logActivity({ userId: user.id, action: "propose", entity: "hosting", entityId: q.packageId, summary: `${user.name} asked for: ${title} on ${q.site}` });
    await approveChange(row.id, user);
    revalidatePath(`/hosting/${q.packageId}`); revalidatePath("/hosting/maintenance");
    return { ok: kind === "quarantine_remove" ? "Being removed now. Refresh in a few seconds." : "Being put back now. Refresh in a few seconds." };
  } catch (e) { return { error: (e as Error).message }; }
}

/**
 * Proposes resetting every WordPress administrator's password on a site, for after a break in. It waits on the
 * Maintenance page for the owner: people are signed out by it, so it is never done on a press alone.
 */
export async function proposeAdminReset(_: Said, fd: FormData): Promise<Said> {
  const user = await requireUser("hosting");
  const id = String(fd.get("id")), name = String(fd.get("name") ?? id);
  try {
    const row = await propose({ packageId: id, site: name, kind: "wp_admin_passwords", key: `admins:${new Date().toISOString().slice(0, 10)}`, risk: "medium", proposedBy: user.name,
      title: "Reset every WordPress administrator's password", detail: "For after a break in, when a password may have been stolen. Every administrator account is given a long random password that nobody is shown, which signs out anyone using a stolen one. Each person then chooses a new password from \"Lost your password?\" on the WordPress sign in page, so tell them first. Nothing on the site is deleted or changed apart from those passwords." });
    if (!row) return { ok: "Already proposed. Look under Hosting, Maintenance." };
    await logActivity({ userId: user.id, action: "propose", entity: "hosting", entityId: id, summary: `${user.name} proposed resetting the WordPress administrator passwords on ${name}` });
    revalidatePath("/hosting/maintenance");
    return { ok: "Proposed. It waits under Hosting, Maintenance for the owner to approve." };
  } catch (e) { return { error: (e as Error).message }; }
}
