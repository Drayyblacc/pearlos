"use server";
import { revalidatePath } from "next/cache";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { approveChange, dismissChange, KINDS, scanSites } from "@/lib/maintenance";
import { safeId } from "@/lib/twentyi";

type State = { ok?: string; error?: string };
const done = () => { revalidatePath("/hosting/maintenance"); revalidatePath("/hosting"); };

export async function approve(_: unknown, fd: FormData): Promise<State> {
  const user = await requireUser("hosting");
  try { await approveChange(String(fd.get("id")), user); done(); return { ok: "Approved. The backup is starting." }; }
  catch (e) { return { error: (e as Error).message }; }
}
/** For a change that was held back because 20i could not take a backup: the owner confirms they have one. */
export async function approveOwnBackup(_: unknown, fd: FormData): Promise<State> {
  const user = await requireUser("hosting");
  if (fd.get("confirm") !== "on") return { error: "Tick the box to confirm you have your own backup first." };
  try { await approveChange(String(fd.get("id")), user, { skipBackup: true }); done(); return { ok: "Approved without a Pearl OS backup." }; }
  catch (e) { return { error: (e as Error).message }; }
}
export async function dismiss(fd: FormData) {
  const user = await requireUser("hosting");
  if (user.role !== "OWNER" && user.role !== "ADMIN") return;
  await dismissChange(String(fd.get("id")), user); done();
}
let scanning = false;
export async function scanNow(): Promise<State> {
  const user = await requireUser("hosting");
  if (scanning) return { ok: "A check is already running. Refresh in a minute." };
  scanning = true;
  void scanSites().then((r) => logActivity({ userId: user.id, action: "scan", entity: "hosting", summary: `Site check asked for by ${user.name}: ${r}` })).catch(() => {}).finally(() => { scanning = false; });
  return { ok: "Checking every site with 20i now. This takes a minute or two: refresh the page to see the results." };
}

const IP = /^(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?$|^[0-9a-f:]{3,39}(?:\/\d{1,3})?$/i;
const TITLES: Record<string, (v: string) => [string, string]> = {
  block_ip: (v) => [`Block ${v}`, "Stops this address reaching the site at all. Undone with one click on the Security tab."],
  unblock_ip: (v) => [`Unblock ${v}`, "Lets this address reach the site again."],
  plugin_off: (v) => [`Switch off the plugin ${v}`, "Deactivates the plugin. Whatever it did on the site stops until it is switched back on in WordPress."],
  plugin_remove: (v) => [`Remove the plugin ${v}`, "Deletes the plugin's files from the site. Unused plugins can still be attacked, so removing them is safer than leaving them switched off."],
  theme_remove: (v) => [`Remove the theme ${v}`, "Deletes an unused theme's files from the site."],
};
/** Something a person asked for from a hosting page. Blocking and unblocking run straight away when the owner asks, because the click is the approval and it is undone in one click. Everything else waits on the Maintenance page for approval, with a backup first. */
export async function requestChange(_: unknown, fd: FormData): Promise<State> {
  const user = await requireUser("hosting");
  const kind = String(fd.get("kind")), packageId = safeId(String(fd.get("packageId"))), site = String(fd.get("site") ?? "").slice(0, 200), value = String(fd.get("value") ?? "").trim();
  if (!TITLES[kind] || !KINDS[kind] || !packageId) return { error: "That is not something that can be asked for here." };
  if (kind.endsWith("_ip") ? !IP.test(value) : !/^[\w.-]{1,120}$/.test(value)) return { error: "That value does not look right." };
  const [title, detail] = TITLES[kind](value);
  const [row] = await db.insert(t.siteChanges).values({ packageId, site, kind, title, detail, params: kind.endsWith("_ip") ? { ip: value, key: value } : { name: value, key: value }, risk: kind.endsWith("_ip") ? "low" : "medium", needsBackup: KINDS[kind].backup, proposedBy: user.name }).returning();
  await logActivity({ userId: user.id, action: "propose", entity: "hosting", entityId: packageId, summary: `${user.name} asked for: ${title} on ${site}` });
  if (!KINDS[kind].backup && user.role === "OWNER") {
    try { await approveChange(row.id, user); done(); revalidatePath(`/hosting/${packageId}`); return { ok: `${title}: being done now. Press Refresh from 20i in a few seconds.` }; }
    catch (e) { return { error: (e as Error).message }; }
  }
  done();
  return { ok: user.role === "OWNER" ? "Added to Maintenance, waiting for your approval there." : "Sent to the owner for approval." };
}
