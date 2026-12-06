"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { applyImport, previewImport, type ImportPreview } from "@/lib/appsync";

export type AppImportState = { error?: string; ok?: string; problems?: string[]; preview?: ImportPreview } | undefined;

/** First press reads the client app and shows what would happen. Second press, with boxes ticked, does it. */
export async function importFromApp(_: AppImportState, fd: FormData): Promise<AppImportState> {
  const user = await requireUser("clients");
  if (user.role === "MEMBER") return { error: "Only the owner or an admin can bring clients in from the client app." };
  try {
    if (fd.get("step") !== "confirm") {
      const preview = await previewImport();
      if (!preview.clients.length) return { error: "The client app answered, but it has no clients." };
      return { preview };
    }
    const done = await applyImport(fd.getAll("client").map(String), fd.getAll("plan").map(String), user.id);
    if (done.linked + done.created + done.plans > 0) await logActivity({ userId: user.id, action: "create", entity: "client", summary: `${user.name} brought in from the client app: ${done.created} new clients, ${done.linked} joined to existing clients, ${done.plans} care plans (switched off)` });
    revalidatePath("/clients"); revalidatePath("/finance");
    const parts = [`${done.created} new ${done.created === 1 ? "client" : "clients"}`, `${done.linked} joined to clients already here`, `${done.plans} care ${done.plans === 1 ? "plan" : "plans"} brought in switched off`];
    return { ok: `Done: ${parts.join(", ")}.${done.plans ? " Check each plan's amount and date under Finance, then switch it on." : ""}`, problems: done.problems, preview: await previewImport().catch(() => undefined) };
  } catch (e) { return { error: (e as Error).message }; }
}
