"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { requestMalwareScan } from "@/lib/twentyi";
import { triageMalware } from "@/lib/maintenance";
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
  canDo?: Finding[]; byHand?: Finding[]; check?: Finding[];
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
      canDo: [...r.plan.coreRepair, ...r.plan.pluginsOff.flatMap((p) => p.files)], byHand: r.plan.byHand, check: r.plan.check,
    };
  } catch (e) { return { error: (e as Error).message }; }
}
