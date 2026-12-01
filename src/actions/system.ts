"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getSettings, saveSettings } from "@/lib/settings";
import { logActivity } from "@/lib/log";
import { sendHeartbeat } from "@/lib/system";
import { runRoutine } from "@/lib/routines";

export type SystemState = { ok?: string; error?: string };

export async function saveHeartbeat(_: SystemState, fd: FormData): Promise<SystemState> {
  const user = await requireUser("settings");
  if (user.role !== "OWNER") return { error: "Only the owner can change this." };
  const url = String(fd.get("heartbeat_url") ?? "").trim();
  if (url) {
    let parsed: URL;
    try { parsed = new URL(url); } catch { return { error: "That is not a web address." }; }
    if (parsed.protocol !== "https:" || url.length > 400) return { error: "Use the https address the watcher gave you." };
  }
  const s = await getSettings();
  s.system = { heartbeatUrl: url };
  await saveSettings(s);
  await logActivity({ userId: user.id, action: "update", entity: "settings", summary: url ? "Alive alarm switched on" : "Alive alarm switched off" });
  revalidatePath("/system");
  if (!url) return { ok: "Switched off. Nothing will tell you if Pearl OS stops." };
  const beat = await sendHeartbeat();
  return beat?.ok ? { ok: "Saved, and the first ping was received. Pearl OS now checks in every five minutes." } : { error: `Saved, but the ping did not get through: ${beat?.note ?? "no answer"}` };
}

export async function checkUpdateNow(_: SystemState): Promise<SystemState> {
  const user = await requireUser("settings");
  if (user.role !== "OWNER") return { error: "Only the owner can do this." };
  const result = await runRoutine("update_check", true);
  revalidatePath("/system");
  return result.startsWith("Failed:") ? { error: result.replace(/^Failed:\s*/, "") } : { ok: result };
}
