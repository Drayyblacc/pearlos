"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { ROUTINES, runRoutine } from "@/lib/routines";

export async function saveRoutine(fd: FormData) {
  const user = await requireUser("routines");
  const key = String(fd.get("key"));
  const def = ROUTINES.find((r) => r.key === key);
  if (!def) return;
  const enabled = fd.get("enabled") === "on";
  const every = Number(fd.get("everyMinutes"));
  const at = String(fd.get("atTime") ?? "");
  await db.update(t.routines).set({
    enabled,
    ...(def.everyMinutes ? { everyMinutes: Math.max(1, Math.min(1440, every || def.everyMinutes)) } : {}),
    ...(def.atTime && /^\d{2}:\d{2}$/.test(at) ? { atTime: at } : {}),
    ...(def.weekday ? { weekday: Math.max(1, Math.min(7, Number(fd.get("weekday")) || def.weekday)) } : {}),
  }).where(eq(t.routines.key, key));
  await logActivity({ userId: user.id, action: "update", entity: "routine", entityId: key, summary: `${user.name} ${enabled ? "updated" : "paused"} the routine ${def.name}` });
  revalidatePath("/routines");
}

export async function runNow(fd: FormData) {
  await requireUser("routines");
  await runRoutine(String(fd.get("key")), true);
  revalidatePath("/routines");
}
