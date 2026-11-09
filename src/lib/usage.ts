import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { User } from "@/db/schema";
import { getSettings } from "./settings";

export type Period = "day" | "week" | "month";
const RESETS: Record<Period, string> = { day: "at midnight", week: "on Monday", month: "on the 1st" };
const LABEL: Record<Period, string> = { day: "today's", week: "this week's", month: "this month's" };

/** Paid AI spend for one person (or the whole team when userId is null) since the start of the day, week (Monday) or month. */
async function spendSince(userId: string | null, period: Period) {
  const who = userId ? sql`and coalesce(m.author_id, c.user_id) = ${userId}` : sql``;
  const r = (await db.execute(sql`select coalesce(sum(m.cost_usd),0)::float as total from messages m join conversations c on c.id = m.conversation_id
    where m.role = 'assistant' ${who} and m.created_at >= date_trunc(${period}, now())`)) as unknown as { total: number }[];
  return Number(r[0]?.total ?? 0);
}

/** What a person has spent on paid AI this month. A reply is charged to whoever asked for it, so in a shared chat each person pays for their own questions. */
export async function monthSpend(userId: string) {
  return spendSince(userId, "month");
}

/** Spend today, this week and this month, for the Team pages. */
export async function spendSummary(userId: string) {
  const [day, week, month] = await Promise.all([spendSince(userId, "day"), spendSince(userId, "week"), spendSince(userId, "month")]);
  return { day, week, month };
}

/**
 * Paid models: always for the owner. For everyone else, until any of their own limits (day, week, month) or the team's limits is reached.
 * A monthly limit of 0 means free models only. Free models (local, and OpenRouter models ending in :free) are always allowed.
 */
export async function paidAllowed(user: User): Promise<{ paid: boolean; freeOnly: boolean; reason: string }> {
  if (user.role === "OWNER") return { paid: true, freeOnly: false, reason: "" };
  if (user.monthlyAiCap === 0) return { paid: false, freeOnly: true, reason: "Paid models are switched off for you" };

  const s = await getSettings();
  const team: [Period, number][] = [["day", s.aiDailyBudget], ["week", s.aiWeeklyBudget], ["month", s.aiMonthlyBudget]];
  for (const [p, cap] of team) {
    if (cap > 0 && (await spendSince(null, p)) >= cap) return { paid: false, freeOnly: false, reason: `The team's paid AI budget for ${p === "day" ? "today" : `this ${p}`} is used up (it resets ${RESETS[p]})` };
  }
  const own: [Period, number | null][] = [["day", user.dailyAiCap], ["week", user.weeklyAiCap], ["month", user.monthlyAiCap]];
  for (const [p, cap] of own) {
    if (cap != null && cap > 0 && (await spendSince(user.id, p)) >= cap) return { paid: false, freeOnly: false, reason: `Your ${LABEL[p]} paid AI allowance is used up (it resets ${RESETS[p]})` };
  }
  return { paid: true, freeOnly: false, reason: "" };
}
