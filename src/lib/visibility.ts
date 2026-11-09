import { eq, or, sql } from "drizzle-orm";
import { t } from "@/db";

/** Tasks a person may see: all business tasks plus their own personal ones. */
export const visibleTasks = (userId: string) => or(eq(t.tasks.personal, false), eq(t.tasks.creatorId, userId))!;
export const businessTasksOnly = sql`${t.tasks.personal} = false`;
