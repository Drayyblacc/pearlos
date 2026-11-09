import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { User } from "@/db/schema";
import { getSettings } from "./settings";

/**
 * What a person has spent on paid AI this month. A reply is charged to whoever asked for it,
 * so in a shared chat each person pays for their own questions.
 */
export async function monthSpend(userId: string) {
  const r = (await db.execute(sql`select coalesce(sum(m.cost_usd),0)::float as total from messages m join conversations c on c.id = m.conversation_id
    where m.role = 'assistant' and coalesce(m.author_id, c.user_id) = ${userId} and m.created_at >= date_trunc('month', now())`)) as unknown as { total: number }[];
  return Number(r[0]?.total ?? 0);
}

/**
 * Paid models are allowed for the owner, and for others until their monthly allowance is used.
 * An allowance of 0 means free models only. Free models (local, and OpenRouter models ending in :free) are always allowed.
 */
export async function paidAllowed(user: User) {
  if (user.role === "OWNER") return { paid: true, spend: 0, cap: null as number | null, teamFull: false };
  // the team budget in Settings is a ceiling for everyone except the owner
  const s = await getSettings();
  const team = (await db.execute(sql`select coalesce(sum(cost_usd),0)::float as total from messages where role = 'assistant' and created_at >= date_trunc('month', now())`)) as unknown as { total: number }[];
  const teamFull = s.aiMonthlyBudget > 0 && Number(team[0]?.total ?? 0) >= s.aiMonthlyBudget;
  if (user.monthlyAiCap == null) return { paid: !teamFull, spend: 0, cap: null, teamFull };
  const spend = await monthSpend(user.id);
  return { paid: !teamFull && user.monthlyAiCap > 0 && spend < user.monthlyAiCap, spend, cap: user.monthlyAiCap, teamFull };
}
