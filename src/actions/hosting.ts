"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { requestMalwareScan } from "@/lib/twentyi";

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
