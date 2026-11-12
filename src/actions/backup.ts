"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getSettings, saveSettings } from "@/lib/settings";
import { logActivity } from "@/lib/log";
import { validTarget } from "@/lib/backup";
import { runRoutine } from "@/lib/routines";

export type BackupState = { ok?: string; error?: string };

export async function saveBackupTarget(_: BackupState, fd: FormData): Promise<BackupState> {
  const user = await requireUser("settings");
  if (user.role !== "OWNER") return { error: "Only the owner can change where backups go." };
  const target = String(fd.get("copy_to") ?? "").trim();
  if (target && !validTarget(target)) return { error: "Use the form user@computer:folder, for example dereck@dereckserver.local:pearlbackups" };
  const s = await getSettings();
  s.backup = { copyTo: target };
  await saveSettings(s);
  await logActivity({ userId: user.id, action: "update", entity: "settings", summary: target ? `Backups now also copied to ${target}` : "Backup copy to a second computer switched off" });
  revalidatePath("/settings");
  return { ok: target ? "Saved. Press Back up now to test the copy." : "Saved. Backups stay on this computer only." };
}

export async function backupNow(_: BackupState): Promise<BackupState> {
  const user = await requireUser("settings");
  if (user.role !== "OWNER") return { error: "Only the owner can run a backup." };
  const result = await runRoutine("backup", true);
  revalidatePath("/settings");
  return result.startsWith("Failed:") ? { error: result.replace(/^Failed:\s*/, "") } : result === "Already running" ? { error: "A backup is already running." } : { ok: result };
}
