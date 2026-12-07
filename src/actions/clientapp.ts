"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { applyImport, applyStaff, previewImport, previewStaff, type ImportPreview } from "@/lib/appsync";
import type { StaffStep } from "@/lib/appimport";
import { welcomeReady } from "@/lib/welcome";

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

export type StaffImportState = { error?: string; ok?: string; problems?: string[]; staff?: StaffStep[]; canEmail?: boolean } | undefined;

/** Owner only. First press reads the staff in the client app. Second press makes an account for each one ticked. */
export async function importStaff(_: StaffImportState, fd: FormData): Promise<StaffImportState> {
  const user = await requireUser("team");
  if (user.role !== "OWNER") return { error: "Only the owner can bring staff accounts in." };
  try {
    if (fd.get("step") !== "confirm") {
      const staff = await previewStaff();
      if (!staff.length) return { error: "The client app answered, but it has no staff logins." };
      return { staff, canEmail: await welcomeReady() };
    }
    const ids = fd.getAll("staff").map(String);
    if (!ids.length) return { error: "Tick at least one person.", staff: await previewStaff(), canEmail: await welcomeReady() };
    const done = await applyStaff(ids, user, fd.get("email_links") === "on");
    revalidatePath("/team");
    const n = done.created.length;
    const said = n === 0 ? "Nobody was added." : `${n} ${n === 1 ? "account" : "accounts"} made: ${done.created.join(", ")}.`
      + (done.emailed ? ` ${done.emailed === n ? "Each" : done.emailed} was emailed a link to choose a password.` : "")
      + (done.notEmailed.length ? ` Not emailed: ${done.notEmailed.join(", ")}. They can use "Forgot your password?" on the sign in page once email is set up, or open their name below and press Reset password.` : "");
    return { ok: said, problems: done.problems, staff: await previewStaff().catch(() => undefined), canEmail: await welcomeReady() };
  } catch (e) { return { error: (e as Error).message }; }
}
