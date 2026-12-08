import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull, like } from "drizzle-orm";
import { db, t } from "@/db";
import { callDoor, doorConfigured, DoorError, reusedKey } from "./door";
import { safeFetch } from "./netguard";
import { planClients, planPlans, type AppClient, type AppMember, type AppProfile, type AppRetainer } from "./appimport";
import { anchorOf } from "./invoicefmt";
import { logActivity } from "./log";
import { loadInvoice } from "./invoice";
import { invoicePdf, pdfEngine } from "./pdf";

// Keeps Pearl OS up to date with the client app. Every couple of minutes it asks the app's change list what is new
// and brings it in: clients, care plans, files clients upload, and client queries and messages, which go to Approvals.
// Things staff did in the app, and Pearl OS's own writes, are skipped where bringing them in would only echo them back.

type Event = { id: number; at: string; table: string; op: string; row_id: string; other_id: string | null; client_id: string | null; actor: string | null; actor_is_internal: boolean | null };
const CURSOR = "client_app_cursor";

async function cursor(): Promise<number | null> {
  const [r] = await db.select({ value: t.settings.value }).from(t.settings).where(eq(t.settings.key, CURSOR));
  const n = (r?.value as { id?: number } | undefined)?.id;
  return typeof n === "number" ? n : null;
}
async function setCursor(id: number) {
  const value = { id, at: new Date().toISOString() };
  await db.insert(t.settings).values({ key: CURSOR, value }).onConflictDoUpdate({ target: t.settings.key, set: { value, updatedAt: new Date() } });
}
/** When Pearl OS last heard from the client app, for showing on a page. */
export async function lastSync(): Promise<string | null> {
  const [r] = await db.select({ value: t.settings.value }).from(t.settings).where(eq(t.settings.key, CURSOR));
  return (r?.value as { at?: string } | undefined)?.at ?? null;
}

async function rows<T>(table: string, ids: string[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...(await callDoor<{ rows: T[] }>("rows.get", { table, ids: ids.slice(i, i + 100) })).rows);
  return out;
}
const clip = (s: string | null | undefined, n: number) => { const v = (s ?? "").trim(); return v.length > n ? `${v.slice(0, n)}...` : v; };

/** A to-do for staff, made once: the marker in its details stops the same thing making a second one. */
async function todo(marker: string, title: string, details: string, priority: "normal" | "high" = "normal") {
  const [have] = await db.select({ id: t.tasks.id }).from(t.tasks).where(like(t.tasks.details, `%[${marker}]%`));
  if (have) return false;
  await db.insert(t.tasks).values({ title: title.slice(0, 200), details: `${details}\n\n[${marker}]`, priority, dueDate: new Date() });
  return true;
}

async function clientName(appId: string | null) {
  if (!appId) return { id: null as string | null, name: "A client", email: null as string | null, contact: null as string | null };
  const [c] = await db.select({ id: t.clients.id, name: t.clients.name, company: t.clients.company, email: t.clients.email }).from(t.clients).where(eq(t.clients.appId, appId));
  return c ? { id: c.id, name: c.company || c.name, email: c.email, contact: c.name } : { id: null, name: "A client not yet in Pearl OS", email: null, contact: null };
}

/** Clients made in the app are joined or created here by the same rules as the import page. One that is unclear becomes a to-do. */
async function bringClients(ids: string[], out: string[]) {
  const app = (await rows<AppClient>("clients", ids)).filter((c) => c.status !== "archived");
  if (!app.length) return;
  const pearl = await db.select({ id: t.clients.id, name: t.clients.name, company: t.clients.company, email: t.clients.email, appId: t.clients.appId }).from(t.clients);
  const fresh = app.filter((c) => !pearl.some((p) => p.appId === c.id));
  if (!fresh.length) return;
  // a client just made has no logins yet, so its own contact fields are all there is to go on
  const members: AppMember[] = [], profiles: AppProfile[] = [];
  for (const step of planClients(fresh, members, profiles, pearl)) {
    if (step.action === "unclear") { if (await todo(`app:client:${step.appId}`, `Join "${step.name}" from the client app by hand`, `A client called ${step.name} was added in the client app. ${step.why}: ${step.pearlName}. Open Clients, From the client app, once that is sorted.`)) out.push(`${step.name} needs joining by hand`); continue; }
    let pearlId = step.pearlId, made = false;
    if (step.action === "create") { const [m] = await db.insert(t.clients).values({ name: step.contact.name, company: step.name, email: step.contact.email, phone: step.contact.phone, status: "active" }).returning({ id: t.clients.id }); pearlId = m.id; made = true; }
    if (!pearlId) continue;
    try { if (!step.known) await callDoor("client.link", { id: step.appId, external_ref: pearlId }, { key: `client:${pearlId}:link` }); }
    catch (e) { if (made) await db.delete(t.clients).where(eq(t.clients.id, pearlId)); throw e; }
    await db.update(t.clients).set({ appId: step.appId, appPushHash: null }).where(eq(t.clients.id, pearlId));
    await logActivity({ actorType: "SYSTEM", action: made ? "create" : "update", entity: "client", entityId: pearlId, summary: made ? `Client ${step.name} came in from the client app` : `Client ${step.name} joined to its record in the client app` });
    out.push(made ? `new client ${step.name}` : `joined ${step.name}`);
  }
}

/** A care plan made in the app comes in switched off, with a to-do to check it, so nothing is invoiced unseen. */
async function bringPlans(ids: string[], out: string[]) {
  const have = new Set((await db.select({ appId: t.plans.appId }).from(t.plans).where(isNotNull(t.plans.appId))).map((p) => p.appId as string));
  for (const p of planPlans(await rows<AppRetainer>("retainers", ids), have)) {
    if (p.action !== "create" || !p.interval) continue;
    const c = await clientName(p.clientAppId);
    if (!c.id) continue; // its client has not come in yet; the import page will offer it
    const nextDate = new Date(`${p.nextDate}T00:00:00Z`);
    await db.insert(t.plans).values({ clientId: c.id, description: p.name, amount: p.amount, currency: p.currency, interval: p.interval, nextDate, anchorDay: anchorOf(nextDate), active: false, appId: p.appId });
    await todo(`app:plan:${p.appId}`, `Check and switch on the care plan "${p.name}" for ${c.name}`, `This care plan was added in the client app and has come into Pearl OS switched off: ${p.currency} ${p.amount.toFixed(2)} ${p.interval}, next period ${p.nextDate}. Check the amount and date under Finance, then switch it on. Nothing is invoiced until you do.`);
    out.push(`care plan ${p.name} for ${c.name}, switched off`);
  }
}

type Query = { id: string; client_id: string; title: string; detail: string | null; number?: number; status?: string };

/**
 * A client's query goes into Approvals like an email does: the inbox agent drafts a reply, a person approves it,
 * and the approved reply is posted back into the client app. Each query comes in once.
 */
async function queueQueries(list: Query[], out: string[]) {
  for (const q of list) {
    const c = await clientName(q.client_id);
    if (!c.id) continue; // its client is not joined yet; it comes in when the client does
    const externalId = `app:query:${q.id}`;
    const [have] = await db.select({ id: t.queueItems.id }).from(t.queueItems).where(eq(t.queueItems.externalId, externalId));
    if (have) continue;
    await db.insert(t.queueItems).values({ source: "app_query", status: "new", externalId, inReplyTo: q.id, fromName: c.contact ? `${c.contact}, ${c.name}` : c.name, fromEmail: c.email,
      subject: clip(q.title, 200) || "Client query", body: `${q.number ? `Query ${q.number} in the client app.\n\n` : ""}${clip(q.title, 300)}\n\n${clip(q.detail, 6000)}`.trim(), clientId: c.id, urgency: "high" });
    out.push(`query from ${c.name}`);
  }
}

/** Queries already open in the app when the two are joined. Safe to call again: each query comes in once. */
export async function bringOpenQueries() {
  const out: string[] = [], all: Query[] = [];
  for (let after: string | null = null, n = 0; n < 100; n++) {
    const page: { rows: Query[]; next: string | null } = await callDoor("rows.list", { table: "queries", after, limit: 200 });
    all.push(...page.rows);
    if (!page.next) break;
    after = page.next;
  }
  await queueQueries(all.filter((q) => q.status === "open" || q.status === "in_progress"), out);
  return out.length;
}

/**
 * Client messages go into Approvals too. Messages in one conversation that arrive before a reply is sent are kept
 * together in one item, so a run of short messages is answered once.
 */
async function bringMessages(events: Event[], out: string[]) {
  type M = { id: string; conversation_id: string; body: string; created_at: string; attachment_name?: string | null };
  const said = (m: M) => `${clip(m.body, 4000)}${m.attachment_name ? `\n(Sent with a file: ${m.attachment_name}. Open the client app to see it.)` : ""}`;
  const msgs = (await rows<M>("messages", events.map((e) => e.row_id))).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const clientOf = new Map(events.map((e) => [e.row_id, e.client_id]));
  for (const m of msgs) {
    const c = await clientName(clientOf.get(m.id) ?? null);
    if (!c.id) continue;
    const mine = await db.select({ id: t.queueItems.id, status: t.queueItems.status, body: t.queueItems.body, references: t.queueItems.references }).from(t.queueItems)
      .where(and(eq(t.queueItems.source, "app_chat"), eq(t.queueItems.inReplyTo, m.conversation_id)));
    if (mine.some((i) => (i.references ?? "").split(" ").includes(m.id))) continue; // already here
    const open = mine.find((i) => i.status === "new" || i.status === "drafted");
    if (open) {
      // a draft a person may already be editing is left alone; one not yet drafted is drafted afresh with the new message in it
      await db.update(t.queueItems).set({ body: `${open.body ?? ""}\n\n${said(m)}`, references: `${open.references ?? ""} ${m.id}`.trim(), receivedAt: new Date(), ...(open.status === "new" ? { error: null } : {}) }).where(eq(t.queueItems.id, open.id));
      continue;
    }
    await db.insert(t.queueItems).values({ source: "app_chat", status: "new", externalId: `app:chat:${m.conversation_id}:${m.id}`, inReplyTo: m.conversation_id, references: m.id, fromName: c.contact ? `${c.contact}, ${c.name}` : c.name, fromEmail: c.email,
      subject: `Message from ${c.name}`, body: said(m), clientId: c.id, urgency: "normal" });
    out.push(`message from ${c.name}`);
  }
}

/** A file a client uploads in the app is copied into their files here, so staff see it without opening the app. */
async function bringFiles(ids: string[], out: string[]) {
  type D = { id: string; client_id: string | null; name: string; mime_type: string | null; file_size: number | null };
  for (const d of await rows<D>("documents", ids)) {
    const c = await clientName(d.client_id);
    if (!c.id) continue;
    const marker = `app:doc:${d.id}`;
    if ((d.file_size ?? 0) > 8_000_000) { await todo(marker, `${c.name} uploaded a large file: ${clip(d.name, 100)}`, `It is over 8 MB, so it was not copied into Pearl OS. Open it in the client app.`); out.push(`large file from ${c.name}`); continue; }
    const [have] = await db.select({ id: t.tasks.id }).from(t.tasks).where(like(t.tasks.details, `%[${marker}]%`));
    if (have) continue;
    const f = await callDoor<{ url: string; name: string; mime: string | null; size: number }>("file.url", { kind: "document", id: d.id });
    const res = await safeFetch(f.url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`The file ${d.name} could not be fetched: the app answered ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > 8_000_000) continue;
    await db.insert(t.clientFiles).values({ clientId: c.id, name: clip(d.name, 150) || "Upload", mime: d.mime_type || f.mime || "application/octet-stream", size: bytes.length, data: bytes.toString("base64"), withInvoices: false, uploadedBy: null });
    await todo(marker, `${c.name} uploaded a file: ${clip(d.name, 100)}`, `It has been copied into ${c.name}'s files in Pearl OS.`);
    await logActivity({ actorType: "SYSTEM", action: "create", entity: "client", entityId: c.id, summary: `${c.name} uploaded "${clip(d.name, 100)}" in the client app; copied into their files` });
    out.push(`file from ${c.name}`);
  }
}

const fingerprint = (v: unknown) => createHash("sha1").update(JSON.stringify(v)).digest("hex");

/**
 * Sends the client app what has changed in Pearl OS for clients and plans it knows about. A change by a colleague only
 * reaches this point after the owner has approved it, because until then the record itself has not changed.
 * Only the fields Pearl OS keeps are sent; anything else the app holds is left as it is.
 */
async function pushChanges(out: string[]) {
  const clients = await db.select().from(t.clients).where(isNotNull(t.clients.appId));
  for (const c of clients) {
    // A detail Pearl OS does not hold is left out, so the app keeps its own. A detail Pearl OS did hold and has since
    // had removed is sent as empty, so the removal shows in the app too. What was last sent is kept to tell the two apart.
    const now: Record<string, string> = Object.fromEntries(Object.entries({ external_ref: c.id, name: c.company || c.name, contact_name: c.name, contact_email: c.email ?? "", contact_phone: c.phone ?? "", status: c.status === "past" ? "archived" : "active" }).filter(([, v]) => v !== ""));
    const text = JSON.stringify(now);
    if (text === c.appPushHash) continue;
    // the first time a joined client is seen, the app already has these details: note them and send nothing
    if (c.appPushHash) {
      let last: Record<string, unknown> = {};
      try { const v: unknown = JSON.parse(c.appPushHash); if (v && typeof v === "object") last = v as Record<string, unknown>; } catch { /* an older note of what was sent: nothing to compare with */ }
      const removed = ["contact_email", "contact_phone"].filter((k) => k in last && !(k in now));
      const args = { ...now, ...Object.fromEntries(removed.map((k) => [k, null])) };
      await callDoor("client.upsert", args, { key: `client:${c.id}:${fingerprint(args)}` });
      out.push(`sent changes to ${c.company || c.name}`);
    }
    await db.update(t.clients).set({ appPushHash: text }).where(eq(t.clients.id, c.id));
  }
  const appOf = new Map(clients.map((c) => [c.id, c.appId as string]));
  for (const p of await db.select().from(t.plans)) {
    const clientApp = appOf.get(p.clientId);
    if (!clientApp || (!p.active && !p.appId)) continue; // a plan never switched on and never in the app stays here
    // a plan made here gets its id for the app before anything is sent, and keeps it, so a retry after a
    // timeout sends the same plan again and can never make a second one in the app
    const creating = !p.appId || p.appPushHash === "pending", id = p.appId ?? randomUUID();
    if (!p.appId) await db.update(t.plans).set({ appId: id, appPushHash: "pending" }).where(eq(t.plans.id, p.id));
    const args = { id, client_id: clientApp, plan_name: p.description, amount: Math.round(p.amount * p.quantity * 100) / 100, currency: p.currency, billing_interval: p.interval === "yearly" ? "annual" : "monthly", status: p.active ? "active" : "paused", renewal_date: p.nextDate.toISOString().slice(0, 10) };
    const hash = fingerprint(args);
    if (hash === p.appPushHash) continue;
    // a plan brought in from the app and not yet touched is left alone; the app takes it as managed here once it is switched on or changed
    if (creating) {
      // if an earlier try did reach the app and the plan has been edited since, the app refuses the repeat: send it as a change instead
      try { await callDoor("plan.upsert", { ...args, start_date: args.renewal_date }, { key: `plan:${id}:create` }); }
      catch (e) { if (!(e instanceof DoorError) || !reusedKey(e)) throw e; await callDoor("plan.upsert", args, { key: `plan:${id}:${hash}` }); }
      out.push(`sent plan ${p.description}`);
    } else if (p.appPushHash) { await callDoor("plan.upsert", args, { key: `plan:${id}:${hash}` }); out.push(`sent plan ${p.description}`); }
    await db.update(t.plans).set({ appId: id, appPushHash: hash }).where(eq(t.plans.id, p.id));
  }
}

type Lead = { id: string; created_at?: string | null; name?: string | null; email?: string | null; phone?: string | null; company?: string | null; service_interest?: string | null; subject?: string | null; notes?: string | null; message?: string | null };
/** Website enquiries the app holds go into Approvals, each once, the same way the older direct reading did. */
async function queueLeads(list: Lead[], out: string[]) {
  for (const l of list) {
    const externalId = `lead:${l.id}`;
    const [dup] = await db.select({ id: t.queueItems.id }).from(t.queueItems).where(eq(t.queueItems.externalId, externalId));
    if (dup) continue;
    await db.insert(t.queueItems).values({
      source: "website", externalId, fromName: clip(l.name, 200), fromEmail: (l.email ?? "").trim().toLowerCase().slice(0, 254),
      subject: clip(l.service_interest ?? l.subject, 200) || "Website enquiry",
      body: [clip(l.notes ?? l.message, 6000), l.phone ? `Phone: ${clip(l.phone, 60)}` : "", l.company ? `Company: ${clip(l.company, 200)}` : ""].filter(Boolean).join("\n"),
      receivedAt: l.created_at ? new Date(l.created_at) : new Date(),
    });
    out.push(`enquiry from ${clip(l.name, 60) || clip(l.email, 60) || "the website"}`);
  }
}

/** Enquiries from the last 30 days that were already in the app when the two were joined. Each comes in once. */
export async function bringRecentLeads() {
  const out: string[] = [], all: Lead[] = [];
  for (let after: string | null = null, n = 0; n < 100; n++) {
    const page: { rows: Lead[]; next: string | null } = await callDoor("rows.list", { table: "leads", after, limit: 200 });
    all.push(...page.rows);
    if (!page.next) break;
    after = page.next;
  }
  const since = Date.now() - 30 * 864e5;
  await queueLeads(all.filter((l) => l.created_at && new Date(l.created_at).getTime() > since), out);
  return out.length;
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const two = (n: number) => Math.round(n * 100) / 100;
const PER_RUN = 8; // a PDF takes a few seconds to make, so a backlog goes across a few at a time

/**
 * Invoices that have been sent to a client show in the client app, read only, with the PDF and a pay link when
 * there is one. A draft never goes, and neither does a quote. An invoice that was sent and later pulled back to a
 * draft is marked void in the app, so the client stops seeing it. The app never emails the client about any of this.
 */
async function pushInvoices(out: string[]) {
  const list = await db.select({ i: t.invoices, appId: t.clients.appId }).from(t.invoices).innerJoin(t.clients, eq(t.clients.id, t.invoices.clientId))
    .where(and(isNotNull(t.clients.appId), eq(t.invoices.kind, "invoice"))).orderBy(asc(t.invoices.issueDate));
  let sent = 0; const problems: string[] = [];
  for (const { i, appId } of list) {
    if (i.status === "draft" && !i.appPushHash) continue;
    const inv = await loadInvoice(i.id);
    if (!inv || !appId) continue;
    const status = i.status === "draft" ? "void" : i.status;
    // the PDF is filed once for each version of what the invoice says, never for a payment or a status change
    const says = fingerprint([i.number, day(i.issueDate), day(i.dueDate), i.currency, i.subject, i.notes, i.terms, i.depositPercent, inv.items.map((x) => [x.description, x.detail, x.period, x.quantity, x.unitPrice])]).slice(0, 12);
    const docRef = `invoice:${i.id}:${says}`;
    const facts = { external_ref: i.id, client_id: appId, number: i.number, issue_date: day(i.issueDate), currency: i.currency, total: two(inv.total), paid: two(inv.paid), status, ...(i.dueDate ? { due_date: day(i.dueDate) } : {}) };
    let last: { hash?: string; doc?: string; pay?: string | null } = {};
    try { const v: unknown = i.appPushHash ? JSON.parse(i.appPushHash) : {}; if (v && typeof v === "object") last = v as typeof last; } catch { /* an unreadable note: send again */ }
    const pay = status === "void" || status === "paid" ? null : i.stripeLinkUrl ?? null;
    const wantDoc = status !== "void" && !!pdfEngine();
    const hash = fingerprint([facts, pay]);
    if (last.hash === hash && (!wantDoc || last.doc === docRef)) continue;
    if (sent >= PER_RUN) break;
    try {
      let doc = last.doc;
      if (wantDoc && last.doc !== docRef) {
        const pdf = await invoicePdf(i.id);
        await callDoor("document.file", { external_ref: docRef, client_id: appId, name: pdf.name, category: "invoice", mime: "application/pdf", data_base64: pdf.file.toString("base64"), visible_to_client: true, notify: false }, { key: `doc:${docRef}` });
        // an older version of the PDF is hidden, never deleted
        if (last.doc) await callDoor("document.withdraw", { external_ref: last.doc }, { key: `doc:${last.doc}:withdraw` }).catch(() => {});
        doc = docRef;
      }
      // a pay link is sent when there is one, cleared when there was one and it has gone, and left out otherwise
      const args = { ...facts, ...(doc ? { document_external_ref: doc } : {}), ...(pay ? { pay_url: pay } : last.pay ? { pay_url: null } : {}) };
      await callDoor("invoice.upsert", args, { key: `invoice:${i.id}:${fingerprint(args)}` });
      await db.update(t.invoices).set({ appPushHash: JSON.stringify({ hash, doc, pay }) }).where(eq(t.invoices.id, i.id));
      sent++;
    } catch (e) { problems.push(`${i.number}: ${(e as Error).message.slice(0, 140)}`); if (problems.length >= 3) break; }
  }
  if (sent) out.push(`sent ${sent} invoice${sent === 1 ? "" : "s"} to the client app`);
  if (problems.length) out.push(`could not send ${problems.join("; ")}`);
}

/** The routine. The first run only notes where the change list has got to: history is brought in from the import page, not replayed. */
export async function syncClientApp(): Promise<string> {
  if (!(await doorConfigured())) return "The client app is not connected";
  let after = await cursor();
  type Page = { events: Event[]; last_id: number; more: boolean };
  if (after === null) {
    let id = 0;
    for (let n = 0; n < 400; n++) { const p: Page = await callDoor("events.since", { after_id: id, limit: 500 }); id = p.last_id || id; if (!p.more) break; }
    await setCursor(id);
    await bringOpenQueries();
    await bringRecentLeads().catch(() => 0); // an app without a leads table is not a reason to fail the join
    return "Connected. From now on anything new in the client app comes in by itself. Use Clients, From the client app, for what is already there";
  }
  const out: string[] = [];
  for (let n = 0; n < 20; n++) {
    const p: Page = await callDoor("events.since", { after_id: after, limit: 500 });
    const ev = p.events;
    const ids = (table: string, f: (e: Event) => boolean) => [...new Set(ev.filter((e) => e.table === table && f(e)).map((e) => e.row_id))];
    const client = (e: Event) => e.op === "insert" && e.actor_is_internal === false;
    // clients first, so a care plan or query in the same batch finds its client
    const c = ids("clients", (e) => e.op !== "delete"); if (c.length) await bringClients(c, out);
    const r = ids("retainers", (e) => e.op === "insert"); if (r.length) await bringPlans(r, out);
    const q = ids("queries", client); if (q.length) await queueQueries(await rows<Query>("queries", q), out);
    const m = ev.filter((e) => e.table === "messages" && client(e)); if (m.length) await bringMessages(m, out);
    const d = ids("documents", client); if (d.length) await bringFiles(d, out);
    const l = ids("leads", (e) => e.op === "insert"); if (l.length) await queueLeads(await rows<Lead>("leads", l), out);
    // only moved on once the whole batch is in; if anything above throws, the same batch is tried again next time
    after = p.last_id || after;
    await setCursor(after);
    if (!p.more) break;
  }
  await pushChanges(out);
  await pushInvoices(out);
  return out.length ? `Done: ${out.join("; ")}` : "Nothing new in the client app";
}
