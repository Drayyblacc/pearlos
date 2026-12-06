"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { str } from "@/lib/format";
import { decide } from "@/lib/changes";

export type ChangeState = { ok?: string; error?: string } | undefined;

export async function decideChange(_: ChangeState, fd: FormData): Promise<ChangeState> {
  const user = await requireUser("queue");
  try {
    const ok = await decide(user, String(fd.get("id") ?? ""), fd.get("do") === "approve", str(fd.get("note"))?.slice(0, 300) ?? null);
    revalidatePath("/queue"); revalidatePath("/clients"); revalidatePath("/finance");
    return { ok };
  } catch (e) { return { error: (e as Error).message }; }
}
