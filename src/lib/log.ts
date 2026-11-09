import "server-only";
import { db, t } from "@/db";
import { clientInfo } from "./auth";

type Entry = {
  userId?: string | null;
  actorType?: "USER" | "AI" | "SYSTEM";
  action: string;
  entity: string;
  entityId?: string | null;
  summary: string;
  meta?: Record<string, unknown>;
};

/** Every change in the system goes through here so the owner sees it in Activity. */
export async function logActivity(e: Entry) {
  let ip: string | null = null;
  try {
    ip = (await clientInfo()).ip;
  } catch {}
  await db.insert(t.activityLog).values({
    userId: e.userId ?? null,
    actorType: e.actorType ?? "USER",
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    summary: e.summary,
    meta: e.meta ?? null,
    ip,
  });
}
