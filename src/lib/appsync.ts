import "server-only";
import { eq, isNotNull } from "drizzle-orm";
import { db, t } from "@/db";
import { callDoor, DoorError } from "./door";
import { planClients, planPlans, type AppClient, type AppMember, type AppProfile, type AppRetainer, type ClientStep, type PlanStep } from "./appimport";
import { anchorOf } from "./invoicefmt";
import { bringOpenQueries } from "./appevents";

/** Every row of one table the door lets Pearl OS read, a page at a time. */
async function listAll<T>(table: string): Promise<T[]> {
  const all: T[] = [];
  for (let after: string | null = null, n = 0; n < 100; n++) {
    const page: { rows: T[]; next: string | null } = await callDoor("rows.list", { table, after, limit: 200 });
    all.push(...page.rows);
    if (!page.next) break;
    after = page.next;
  }
  return all;
}

export type ImportPreview = { clients: ClientStep[]; plans: (PlanStep & { client: string })[] };

/** What bringing everything in would do. Reads only: nothing is saved here or in the app. */
export async function previewImport(): Promise<ImportPreview> {
  const [app, members, profiles, retainers] = await Promise.all([listAll<AppClient>("clients"), listAll<AppMember>("client_members"), listAll<AppProfile>("profiles"), listAll<AppRetainer>("retainers")]);
  const pearl = await db.select({ id: t.clients.id, name: t.clients.name, company: t.clients.company, email: t.clients.email, appId: t.clients.appId }).from(t.clients);
  const have = new Set((await db.select({ appId: t.plans.appId }).from(t.plans).where(isNotNull(t.plans.appId))).map((p) => p.appId as string));
  const names = new Map(app.map((c) => [c.id, c.name]));
  return { clients: planClients(app, members, profiles, pearl), plans: planPlans(retainers, have).map((p) => ({ ...p, client: names.get(p.clientAppId) ?? "Unknown client" })) };
}

/**
 * Does the ticked steps. Clients are joined or created first, then their care plans, which always come in switched
 * off. The preview is worked out again here, so a stale page can never act on something that has since changed.
 */
export async function applyImport(clientIds: string[], planIds: string[], userId: string) {
  const fresh = await previewImport();
  const done = { linked: 0, created: 0, plans: 0, problems: [] as string[] };
  const want = new Set(clientIds), wantPlans = new Set(planIds);
  const pearlFor = new Map<string, string>(fresh.clients.filter((c) => c.action === "linked" && c.pearlId).map((c) => [c.appId, c.pearlId as string]));
  for (const c of fresh.clients) {
    if (!want.has(c.appId) || (c.action !== "link" && c.action !== "create")) continue;
    try {
      let pearlId = c.pearlId;
      if (c.action === "create") {
        const notes = [c.logins.length ? `Other logins in the client app: ${c.logins.join(", ")}` : ""].filter(Boolean).join("\n") || null;
        const [made] = await db.insert(t.clients).values({ name: c.contact.name, company: c.name, email: c.contact.email, phone: c.contact.phone, status: c.status === "archived" ? "past" : "active", notes, ownerId: userId }).returning({ id: t.clients.id });
        pearlId = made.id;
      } else if (pearlId) {
        // fill what Pearl OS lacks; never overwrite what is already there
        const [cur] = await db.select({ email: t.clients.email, phone: t.clients.phone }).from(t.clients).where(eq(t.clients.id, pearlId));
        if (cur && ((!cur.email && c.contact.email) || (!cur.phone && c.contact.phone))) await db.update(t.clients).set({ email: cur.email || c.contact.email, phone: cur.phone || c.contact.phone }).where(eq(t.clients.id, pearlId));
      }
      if (!pearlId) continue;
      try { if (!c.known) await callDoor("client.link", { id: c.appId, external_ref: pearlId }, { key: `client:${pearlId}:link` }); }
      catch (e) {
        // a client made a moment ago and then refused by the app is taken back out, so a retry does not make a second one
        if (c.action === "create") await db.delete(t.clients).where(eq(t.clients.id, pearlId));
        throw e;
      }
      await db.update(t.clients).set({ appId: c.appId, appPushHash: null }).where(eq(t.clients.id, pearlId));
      pearlFor.set(c.appId, pearlId);
      if (c.action === "create") done.created++; else done.linked++;
    } catch (e) {
      done.problems.push(`${c.name}: ${(e as Error).message}`);
      if (e instanceof DoorError && ["unreachable", "unauthorised", "not_connected"].includes(e.code)) break; // the door itself is the problem; stop
    }
  }
  for (const p of fresh.plans) {
    if (!wantPlans.has(p.appId) || p.action !== "create" || !p.interval) continue;
    const clientId = pearlFor.get(p.clientAppId);
    if (!clientId) { done.problems.push(`${p.name} for ${p.client}: its client is not joined yet, so the plan was left out`); continue; }
    const nextDate = new Date(`${p.nextDate}T00:00:00Z`);
    await db.insert(t.plans).values({ clientId, description: p.name, amount: p.amount, currency: p.currency, interval: p.interval, nextDate, anchorDay: anchorOf(nextDate), active: false, appId: p.appId });
    done.plans++;
  }
  // queries already open for the clients just joined go into Approvals
  await bringOpenQueries().catch((e) => done.problems.push(`Open queries were not read: ${(e as Error).message}`));
  return done;
}
