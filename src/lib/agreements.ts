import "server-only";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { db, t } from "@/db";
import { callDoor, doorConfigured } from "./door";
import { buildSignedCopy, sha256Hex, type SignatureRecord } from "./signedcopy";
import { legalLine } from "./invoicefmt";
import { getSettings } from "./settings";
import { logActivity } from "./log";
import { alertSender, notify } from "./notify";
import { sendMail } from "./mail";

// Agreements a client signs in the client app. Pearl OS keeps the file, offers it through the door, and when the
// client has signed it builds the signed copy, emails it to them and files it in their Documents in the app.

const clean = (name: string) => name.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150);
const signedName = (title: string) => `Signed ${clean(title).replace(/\.pdf$/i, "")}.pdf`;

/**
 * The client's record in the client app, joining the two the first time it is needed. A client already in the app
 * under the same name is linked; only when there is none is one created. Two with the same name are never guessed between.
 */
export async function ensureAppClient(clientId: string): Promise<string> {
  const [c] = await db.select().from(t.clients).where(eq(t.clients.id, clientId));
  if (!c) throw new Error("That client no longer exists.");
  if (c.appId) return c.appId;
  type Row = { id: string; name: string; external_ref: string | null };
  const all: Row[] = [];
  for (let after: string | null = null, n = 0; n < 50; n++) {
    const page: { rows: Row[]; next: string | null } = await callDoor("rows.list", { table: "clients", after, limit: 200 });
    all.push(...page.rows);
    if (!page.next) break;
    after = page.next;
  }
  const key = (v: string | null | undefined) => (v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  let appId = all.find((r) => r.external_ref === c.id)?.id;
  if (!appId) {
    const same = all.filter((r) => !r.external_ref && (key(r.name) === key(c.company) || key(r.name) === key(c.name)) && key(r.name));
    if (same.length > 1) throw new Error(`The client app has ${same.length} clients named "${same[0].name}". Rename or merge them there so Pearl OS can tell which one this is.`);
    if (same.length === 1) appId = (await callDoor<{ id: string }>("client.link", { id: same[0].id, external_ref: c.id }, { key: `client:${c.id}:link` })).id;
    else appId = (await callDoor<{ id: string }>("client.upsert", { external_ref: c.id, name: c.company || c.name, contact_name: c.name, contact_email: c.email, contact_phone: c.phone, website: null, status: "active" }, { key: `client:${c.id}:create`, silent: true })).id;
  }
  await db.update(t.clients).set({ appId, appPushHash: null }).where(eq(t.clients.id, c.id));
  return appId;
}

/** Offers a draft agreement for signing in the client app, and drafts the email that tells the client, for approval. */
export async function offerAgreement(id: string) {
  const [a] = await db.select().from(t.agreements).where(eq(t.agreements.id, id));
  if (!a) throw new Error("That agreement no longer exists.");
  if (a.status !== "draft") throw new Error("Only a draft can be offered.");
  const appId = await ensureAppClient(a.clientId);
  // the app tells nobody: the one message the client gets is the email below, which a person approves
  const r = await callDoor<{ id: string; link_url: string | null }>("agreement.offer", { external_ref: a.id, client_id: appId, title: a.title, pdf_base64: a.pdf, make_link: true, notify: false, ...(a.summary ? { summary: a.summary } : {}), ...(a.signerEmail ? { signer_email: a.signerEmail } : {}) }, { key: `agreement:${a.id}:offer` });
  await db.update(t.agreements).set({ status: "offered", remoteId: r.id, linkUrl: r.link_url, offeredAt: new Date(), lastError: null }).where(eq(t.agreements.id, id));
  const [c] = await db.select().from(t.clients).where(eq(t.clients.id, a.clientId));
  const to = a.signerEmail || c?.email;
  if (!to) return { drafted: null as string | null };
  const s = await getSettings();
  const first = (c?.name ?? "").split(" ")[0] || "there";
  const area = s.company.accounts.clientArea;
  const body = `Hi ${first},\n\nYour agreement "${a.title}" is ready to sign.\n\n${area ? `If you have a login to the client area, sign in at ${area} and open Agreements.\n\n` : ""}${r.link_url ? `${area ? "Or sign" : "Sign"} here without logging in. This link is for you only and works once:\n${r.link_url}\n\n` : ""}Signing takes under a minute: read the agreement, type your full name and tick the box. A signed copy is emailed to you straight away and kept in your Documents.\n\nAny questions, just reply to this email.\n\nKind regards`;
  const [item] = await db.insert(t.queueItems).values({
    source: "agreement", status: "drafted", externalId: `agreement:${a.id}:offer`,
    fromName: c?.name ?? to, fromEmail: to, subject: `Agreement to sign: ${a.title}`, body: `Agreement ready to sign for ${c?.name ?? to}.`,
    clientId: a.clientId, category: "contract or agreement", urgency: "normal", summary: `Ask ${c?.name ?? to} to sign "${a.title}"`,
    draftTo: to, draftSubject: `Agreement to sign: ${a.title}`, draftBody: body,
  }).returning({ id: t.queueItems.id });
  return { drafted: item.id };
}

export async function withdrawAgreement(id: string) {
  const [a] = await db.select().from(t.agreements).where(eq(t.agreements.id, id));
  if (!a || a.status !== "offered") throw new Error("Only an agreement waiting to be signed can be withdrawn.");
  if (a.remoteId) await callDoor("agreement.withdraw", { id: a.remoteId }, { key: `agreement:${a.id}:withdraw` });
  await db.update(t.agreements).set({ status: "withdrawn", linkUrl: null }).where(eq(t.agreements.id, id));
}

/** Builds and keeps the signed copy once a signature exists. Safe to call again: a signed agreement is left alone. */
export async function completeAgreement(id: string, sig: SignatureRecord) {
  const [row] = await db.select({ a: t.agreements, client: t.clients }).from(t.agreements).innerJoin(t.clients, eq(t.clients.id, t.agreements.clientId)).where(eq(t.agreements.id, id));
  if (!row || row.a.status === "signed") return false;
  const { a, client } = row;
  // the app signed whatever file it held. If that is not the file Pearl OS offered, the signature is not for this agreement
  if (sig.method !== "uploaded" && sig.documentSha256 !== a.sha256) {
    const why = "The client app holds a signature, but for a different file than the one Pearl OS offered. Nothing was marked signed. Withdraw this agreement and offer it again.";
    if (a.lastError !== why) { await db.update(t.agreements).set({ lastError: why }).where(eq(t.agreements.id, id)); await notify(`Agreement signature does not match: ${a.title}`, `${client.company || client.name}\n\n${why}`).catch(() => {}); }
    return false;
  }
  const s = await getSettings();
  const original = Buffer.from(a.pdf, "base64");
  const who = client.company || client.name;
  const signed = Buffer.from(await buildSignedCopy(original, { title: a.title, client: who, company: s.company.name, legal: legalLine(s.company), reference: a.id, originalSha: a.sha256, linkSentTo: a.signerEmail || client.email }, sig));
  await db.update(t.agreements).set({ status: "signed", signedAt: new Date(sig.signedAt), evidence: sig, signedPdf: signed.toString("base64"), linkUrl: null, lastError: null }).where(eq(t.agreements.id, id));
  await db.insert(t.clientFiles).values({ clientId: a.clientId, name: signedName(a.title), mime: "application/pdf", size: signed.length, data: signed.toString("base64"), withInvoices: false, uploadedBy: null });
  await logActivity({ actorType: "SYSTEM", action: "update", entity: "client", entityId: a.clientId, summary: `Agreement "${a.title}" signed by ${sig.typedName} for ${who}` });
  if (sig.method !== "uploaded") await notify(`Agreement signed: ${a.title}`, `${sig.typedName} signed for ${who}. The signed copy is on the client's page, and is being emailed to them and filed in their Documents in the client app.`).catch(() => {});
  return true;
}

/** The two things that follow a signature: the copy to the client, and the copy in their Documents. Each is tried until it works. */
async function finishSteps(id: string) {
  const [row] = await db.select({ a: t.agreements, client: t.clients }).from(t.agreements).innerJoin(t.clients, eq(t.clients.id, t.agreements.clientId)).where(eq(t.agreements.id, id));
  if (!row || row.a.status !== "signed" || !row.a.signedPdf || !row.a.evidence) return;
  const { a, client } = row, signedPdf = row.a.signedPdf, ev = row.a.evidence;
  const file = Buffer.from(signedPdf, "base64"), name = signedName(a.title), problems: string[] = [];
  if (!a.copySentAt && ev.method !== "uploaded") {
    try {
      const s = await getSettings();
      const to = ev.signerEmail || a.signerEmail || client.email;
      if (!to) throw new Error("there is no email address for the signer or the client");
      const acc = (s.agent.defaultSendAccountId ? (await db.select().from(t.mailAccounts).where(eq(t.mailAccounts.id, s.agent.defaultSendAccountId)))[0] : null) ?? await alertSender();
      if (!acc) throw new Error("no mailbox is connected to send it from. Add one in Inbox, Mail accounts");
      const first = (ev.typedName || client.name).split(" ")[0];
      await sendMail(acc, { to, subject: `Signed copy: ${a.title}`, attachments: [{ filename: name, content: file }],
        text: `Hi ${first},\n\nThank you for signing "${a.title}". Your signed copy is attached for your records.${(await doorConfigured()) ? " It is also kept in your Documents in the client area." : ""}\n\nThe last page records when and how it was signed.\n\nKind regards\n${s.company.name}` }, { keepCopy: true });
      await db.update(t.agreements).set({ copySentAt: new Date() }).where(eq(t.agreements.id, id));
      await logActivity({ actorType: "SYSTEM", action: "create", entity: "client", entityId: a.clientId, summary: `Signed copy of "${a.title}" emailed to ${to}` });
    } catch (e) { problems.push(`The signed copy was not emailed: ${(e as Error).message}`); }
  }
  if (!a.filedAt && (await doorConfigured())) {
    try {
      const appId = await ensureAppClient(a.clientId);
      await callDoor("document.file", { external_ref: `agreement:${a.id}:signed`, client_id: appId, name, category: "contract", mime: "application/pdf", data_base64: signedPdf, visible_to_client: true, notify: false }, { key: `agreement:${a.id}:file` });
      await db.update(t.agreements).set({ filedAt: new Date() }).where(eq(t.agreements.id, id));
    } catch (e) { problems.push(`The signed copy was not filed in the client app: ${(e as Error).message}`); }
  }
  const lastError = problems.join(" ") || null;
  if (lastError !== a.lastError) await db.update(t.agreements).set({ lastError }).where(eq(t.agreements.id, id));
}

/** A signed copy that came back by email or on paper: kept as the signed agreement, with a page recording when it was filed. */
export async function recordUploadedSigned(id: string, bytes: Buffer, signedBy: string) {
  const [a] = await db.select().from(t.agreements).where(eq(t.agreements.id, id));
  if (!a || a.status === "signed") throw new Error("That agreement is already signed or no longer exists.");
  if (a.status === "offered" && a.remoteId) await callDoor("agreement.withdraw", { id: a.remoteId }, { key: `agreement:${a.id}:withdraw` }).catch(() => {});
  // the uploaded file is the signed agreement itself, so it replaces the file the record page is added to
  await db.update(t.agreements).set({ pdf: bytes.toString("base64"), sha256: sha256Hex(bytes) }).where(eq(t.agreements.id, id));
  await completeAgreement(id, { typedName: signedBy, signerEmail: "", method: "uploaded", signedAt: new Date().toISOString() });
  await finishSteps(id);
}

/** The routine: asks the client app about each agreement waiting to be signed, and finishes anything a signature set off. */
export async function checkAgreements(): Promise<{ connected: boolean; checked: number; signed: string[]; errors: string[] }> {
  if (!(await doorConfigured())) return { connected: false, checked: 0, signed: [], errors: [] };
  const waiting = await db.select({ id: t.agreements.id, remoteId: t.agreements.remoteId, title: t.agreements.title }).from(t.agreements)
    .where(eq(t.agreements.status, "offered")).orderBy(asc(t.agreements.updatedAt)).limit(40);
  const signed: string[] = [], errors: string[] = [];
  // for a signature by link the app sends no email address and may send no internet address: a link proves neither
  type Remote = { agreement: { status: string }; signature: { typed_name: string; signer_email: string | null; method: string; signed_at: string; ip: string | null; user_agent: string | null; document_sha256: string } | null };
  for (const w of waiting) {
    if (!w.remoteId) continue;
    try {
      const r = await callDoor<Remote>("agreement.get", { id: w.remoteId });
      if (r.agreement.status === "signed" && r.signature) {
        const g = r.signature;
        if (await completeAgreement(w.id, { typedName: g.typed_name, signerEmail: g.signer_email ?? "", method: g.method, signedAt: g.signed_at, ip: g.ip ?? undefined, userAgent: g.user_agent ?? undefined, documentSha256: g.document_sha256 })) signed.push(w.title);
      } else if (r.agreement.status === "withdrawn" || r.agreement.status === "expired") {
        await db.update(t.agreements).set({ status: "withdrawn", linkUrl: null, lastError: `The client app shows this agreement as ${r.agreement.status}.` }).where(eq(t.agreements.id, w.id));
      } else await db.update(t.agreements).set({ updatedAt: new Date() }).where(eq(t.agreements.id, w.id)); // so the oldest checked comes first next time
    } catch (e) { errors.push(`${w.title}: ${(e as Error).message}`); }
  }
  const unfinished = await db.select({ id: t.agreements.id }).from(t.agreements).where(and(eq(t.agreements.status, "signed"), or(isNull(t.agreements.copySentAt), isNull(t.agreements.filedAt)))).limit(20);
  for (const u of unfinished) await finishSteps(u.id).catch((e) => errors.push((e as Error).message));
  return { connected: true, checked: waiting.length, signed, errors };
}
