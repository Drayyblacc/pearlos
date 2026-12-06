import "server-only";
import { desc, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { logActivity } from "./log";
import { notify } from "./notify";
import { anchorOf } from "./invoicefmt";
import { CLIENT_FIELDS, PLAN_FIELDS, changedOnly, conflicts, diff } from "./changefmt";
import { callDoor, doorConfigured } from "./door";

// Edits to a client or a plan by anyone but the owner wait here until the owner approves them.
// The owner's own edits never come through this file: they are saved directly.

type Who = { id: string; name: string; role: string };
export const needsApproval = (user: Who) => user.role !== "OWNER";

async function ask(user: Who, r: { entity: "client" | "plan"; entityId: string | null; op: "update" | "create" | "delete"; clientId: string | null; label: string; before?: Record<string, unknown>; after?: Record<string, unknown> }, what: string) {
  const [made] = await db.insert(t.changeRequests).values({ ...r, before: r.before ?? null, after: r.after ?? null, requestedBy: user.id }).returning({ id: t.changeRequests.id });
  await logActivity({ userId: user.id, action: "create", entity: r.entity, entityId: r.entityId, summary: `${user.name} asked to ${what}. Waiting for the owner` });
  await notify(`Change waiting for your approval`, `${user.name} asked to ${what}.\n\nNothing has changed yet. Open Pearl OS, Approvals, to approve or reject it.`).catch(() => {});
  return made.id;
}

/** A client edit by someone who needs approval. False when nothing actually differs. */
export async function askClientEdit(user: Who, id: string, data: Record<string, unknown>) {
  const [c] = await db.select().from(t.clients).where(eq(t.clients.id, id));
  if (!c) return false;
  const ch = changedOnly(c as unknown as Record<string, unknown>, data, CLIENT_FIELDS);
  if (!Object.keys(ch.after).length) return false;
  await ask(user, { entity: "client", entityId: id, op: "update", clientId: id, label: c.company || c.name, ...ch }, `change ${diff(ch.before, ch.after, CLIENT_FIELDS).map((d) => d.label.toLowerCase()).join(", ")} for ${c.company || c.name}`);
  return true;
}
export async function askClientDelete(user: Who, id: string) {
  const [c] = await db.select().from(t.clients).where(eq(t.clients.id, id));
  if (!c) return;
  await ask(user, { entity: "client", entityId: id, op: "delete", clientId: id, label: c.company || c.name }, `delete the client ${c.company || c.name}`);
}
export async function askPlanCreate(user: Who, clientId: string, plan: Record<string, unknown>) {
  const [c] = await db.select({ name: t.clients.name, company: t.clients.company }).from(t.clients).where(eq(t.clients.id, clientId));
  const who = c ? c.company || c.name : "a client";
  await ask(user, { entity: "plan", entityId: null, op: "create", clientId, label: `${plan.description} for ${who}`, after: plan }, `add a ${plan.interval} plan for ${who}: ${plan.description} (${plan.currency} ${plan.amount})`);
}
export async function askPlanChange(user: Who, planId: string, op: "update" | "delete", after?: Record<string, unknown>) {
  const [row] = await db.select({ p: t.plans, name: t.clients.name, company: t.clients.company }).from(t.plans).innerJoin(t.clients, eq(t.clients.id, t.plans.clientId)).where(eq(t.plans.id, planId));
  if (!row) return;
  const who = row.company || row.name, label = `${row.p.description} for ${who}`;
  if (op === "delete") { await ask(user, { entity: "plan", entityId: planId, op, clientId: row.p.clientId, label }, `delete the plan ${label}`); return; }
  const ch = changedOnly(row.p as unknown as Record<string, unknown>, after ?? {}, PLAN_FIELDS);
  if (!Object.keys(ch.after).length) return;
  await ask(user, { entity: "plan", entityId: planId, op, clientId: row.p.clientId, label, ...ch }, "active" in ch.after ? `switch ${ch.after.active ? "on" : "off"} the plan ${label}` : `change the plan ${label}`);
}

/** Does an approved request. Throws with a plain reason when it can no longer be done as asked. */
async function apply(r: typeof t.changeRequests.$inferSelect) {
  const after = r.after ?? {}, before = r.before ?? {};
  if (r.entity === "client") {
    const [c] = r.entityId ? await db.select().from(t.clients).where(eq(t.clients.id, r.entityId)) : [];
    if (!c) throw new Error("That client no longer exists.");
    if (r.op === "delete") { await db.delete(t.clients).where(eq(t.clients.id, c.id)); return { snapshot: c }; }
    const clash = conflicts(c as unknown as Record<string, unknown>, before, after);
    if (clash.length) throw new Error(`${clash.join(" and ")} ${clash.length === 1 ? "has" : "have"} been changed by someone else since this was asked for. Reject it and ask for the change again.`);
    const set: Record<string, unknown> = {};
    for (const f of CLIENT_FIELDS) if (f in after) set[f] = after[f];
    await db.update(t.clients).set(set).where(eq(t.clients.id, c.id));
    return {};
  }
  if (r.op === "create") {
    if (!r.clientId) throw new Error("That client no longer exists.");
    const first = new Date(String(after.nextDate));
    if (Number.isNaN(first.getTime()) || !(Number(after.amount) > 0)) throw new Error("The plan asked for has no usable amount or date.");
    await db.insert(t.plans).values({ clientId: r.clientId, description: String(after.description ?? "Service"), amount: Number(after.amount), quantity: Number(after.quantity ?? 1), currency: String(after.currency ?? "GBP"),
      interval: after.interval === "yearly" ? "yearly" : "monthly", nextDate: first, anchorDay: anchorOf(first), leadDays: Number(after.leadDays ?? 0), dueDays: Number(after.dueDays ?? 14) });
    return {};
  }
  const [p] = r.entityId ? await db.select().from(t.plans).where(eq(t.plans.id, r.entityId)) : [];
  if (!p) throw new Error("That plan no longer exists.");
  if (r.op === "delete") { await releasePlan(p.appId); await db.delete(t.plans).where(eq(t.plans.id, p.id)); return { snapshot: p }; }
  const clash = conflicts(p as unknown as Record<string, unknown>, before, after);
  if (clash.length) throw new Error(`${clash.join(" and ")} ${clash.length === 1 ? "has" : "have"} been changed since this was asked for. Reject it and ask again.`);
  if ("active" in after) await db.update(t.plans).set({ active: !!after.active }).where(eq(t.plans.id, p.id));
  return {};
}

/** A plan deleted here is marked cancelled in the client app, so the app does not go on showing it as live. */
export async function releasePlan(appId: string | null) {
  if (!appId || !(await doorConfigured())) return;
  await callDoor("plan.upsert", { id: appId, status: "cancelled" }, { key: `plan:${appId}:cancel` }).catch(() => {});
}

export async function decide(owner: Who, id: string, approve: boolean, note: string | null) {
  if (owner.role !== "OWNER") throw new Error("Only the owner can approve or reject a change.");
  const [r] = await db.select().from(t.changeRequests).where(eq(t.changeRequests.id, id));
  if (!r || r.status !== "waiting") throw new Error("That change has already been decided.");
  const what = `${r.op === "create" ? "add" : r.op} ${r.entity} ${r.label}`;
  if (!approve) {
    await db.update(t.changeRequests).set({ status: "rejected", decidedBy: owner.id, decidedAt: new Date(), note }).where(eq(t.changeRequests.id, id));
    await logActivity({ userId: owner.id, action: "update", entity: r.entity, entityId: r.entityId, summary: `${owner.name} rejected the request to ${what}${note ? `: ${note}` : ""}` });
    return "Rejected. Nothing was changed.";
  }
  const done = await apply(r);
  await db.update(t.changeRequests).set({ status: "approved", decidedBy: owner.id, decidedAt: new Date(), note }).where(eq(t.changeRequests.id, id));
  await logActivity({ userId: owner.id, action: r.op === "create" ? "create" : r.op, entity: r.entity, entityId: r.entityId, summary: `${owner.name} approved the request to ${what}`, meta: { requestedBy: r.requestedBy, before: r.before, after: r.after, ...done } });
  return "Approved and done.";
}

/** What the Approvals page shows: everything waiting for the owner, or for anyone else their own recent requests. */
export async function changesFor(user: Who) {
  const rows = await db.select({ r: t.changeRequests, by: t.users.name }).from(t.changeRequests).leftJoin(t.users, eq(t.users.id, t.changeRequests.requestedBy)).orderBy(desc(t.changeRequests.createdAt)).limit(60);
  const mine = user.role === "OWNER" ? rows.filter((x) => x.r.status === "waiting") : rows.filter((x) => x.r.requestedBy === user.id).slice(0, 8);
  return mine.map(({ r, by }) => ({ id: r.id, entity: r.entity, op: r.op, label: r.label, status: r.status, by: by ?? "Someone", at: r.createdAt.toISOString(), note: r.note,
    changes: r.op === "update" ? diff(r.before ?? {}, r.after ?? {}, r.entity === "client" ? CLIENT_FIELDS : PLAN_FIELDS) : r.op === "create" ? diff({}, r.after ?? {}, PLAN_FIELDS) : [] }));
}
