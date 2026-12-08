import Link from "next/link";
import { addClientFile, changeClientFile } from "@/actions/finance";
import { AgreementsCard } from "@/components/AgreementBits";
import { DirectDebitCard } from "@/components/DirectDebit";
import { mandateOf } from "@/lib/directdebit";
import { stripeConfigured } from "@/lib/stripe";
import { doorConfigured } from "@/lib/door";
import { notFound } from "next/navigation";
import { desc, eq, sql } from "drizzle-orm";
import { Trash2, Plus, Paperclip } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { getSettings } from "@/lib/settings";
import { ClientForm } from "@/components/ClientForm";
import { PageHead, Status } from "@/components/ui";
import { deleteClient } from "@/actions/crm";
import { date, money, dateTime } from "@/lib/format";

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ held?: string }> }) {
  const held = (await searchParams).held === "1";
  const user = await requireUser("clients");
  const { id } = await params;
  const [c] = await db.select().from(t.clients).where(eq(t.clients.id, id));
  if (!c) notFound();
  const s = await getSettings();
  const projects = canOpen(user, "projects") ? await db.select().from(t.projects).where(eq(t.projects.clientId, id)).orderBy(desc(t.projects.updatedAt)) : [];
  const invoices = canOpen(user, "finance") ? await db.select({
    i: t.invoices,
    total: sql<number>`coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = "invoices"."id"),0)::float`,
  }).from(t.invoices).where(eq(t.invoices.clientId, id)).orderBy(desc(t.invoices.issueDate)) : [];
  const agreementRows = (await db.select({ id: t.agreements.id, title: t.agreements.title, status: t.agreements.status, signerEmail: t.agreements.signerEmail, linkUrl: t.agreements.linkUrl, lastError: t.agreements.lastError, offeredAt: t.agreements.offeredAt, signedAt: t.agreements.signedAt, evidence: t.agreements.evidence, copySentAt: t.agreements.copySentAt, filedAt: t.agreements.filedAt, hasSigned: sql<boolean>`${t.agreements.signedPdf} is not null` })
    .from(t.agreements).where(eq(t.agreements.clientId, id)).orderBy(desc(t.agreements.createdAt)))
    .map((a) => ({ id: a.id, title: a.title, status: a.status, signerEmail: a.signerEmail, linkUrl: a.linkUrl, lastError: a.lastError, offeredAt: a.offeredAt?.toISOString() ?? null, signedAt: a.signedAt?.toISOString() ?? null, signedBy: a.evidence?.typedName ?? null, method: a.evidence?.method ?? null, copySent: !!a.copySentAt, filed: !!a.filedAt, hasSigned: a.hasSigned }));
  const connected = await doorConfigured();
  const dd = canOpen(user, "finance") ? await mandateOf(id) : null;
  const stripeOn = await stripeConfigured();
  const files = await db.select({ id: t.clientFiles.id, name: t.clientFiles.name, size: t.clientFiles.size, withInvoices: t.clientFiles.withInvoices, createdAt: t.clientFiles.createdAt }).from(t.clientFiles).where(eq(t.clientFiles.clientId, id)).orderBy(desc(t.clientFiles.createdAt));
  return (
    <>
      <PageHead eyebrow="Client" title={c.name} sub={c.company ?? undefined}>
        <Status value={c.status} />
        {user.role !== "MEMBER" && (
          <form action={deleteClient}><input type="hidden" name="id" value={c.id} /><button className="btn danger sm"><Trash2 /> Delete</button></form>
        )}
      </PageHead>
      {held && <div className="flash ok" style={{ marginBottom: 16 }}>Your change has been sent to the owner. Nothing has changed yet: it takes effect when the owner approves it. You can follow it under Approvals.</div>}
      <div className="grid g2">
        <div className="card"><div className="card-head"><span className="h2">Details</span></div><ClientForm c={c} /></div>
        <div className="stack">
          <div className="card">
            <div className="card-head"><span className="h2">Files</span></div>
            <p className="faint" style={{ marginTop: 0, fontSize: 12.5 }}>Keep this client&apos;s agreement and other papers here. A file marked to go with invoices is attached to every invoice email to them.</p>
            {files.map((f) => (
              <div key={f.id} className="row between" style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}>
                <div style={{ minWidth: 0 }}><a href={`/api/client-file/${f.id}`}><b>{f.name}</b></a><div className="faint" style={{ fontSize: 12 }}>{Math.ceil(f.size / 1024)} KB{f.withInvoices ? " · goes with every invoice" : ""}</div></div>
                <div className="row" style={{ gap: 4 }}>
                  <form action={changeClientFile}><input type="hidden" name="id" value={f.id} /><button className="btn sm" title={f.withInvoices ? "Stop attaching it to invoice emails" : "Attach it to every invoice email to this client"}><Paperclip /> {f.withInvoices ? "Stop sending" : "Send with invoices"}</button></form>
                  <form action={changeClientFile}><input type="hidden" name="id" value={f.id} /><input type="hidden" name="delete" value="1" /><button className="icon-btn" title="Remove this file"><Trash2 /></button></form>
                </div>
              </div>
            ))}
            <form action={addClientFile} className="row wrap" style={{ marginTop: 10 }}>
              <input type="hidden" name="clientId" value={c.id} />
              <input type="file" name="file" accept=".pdf,.docx,.png,.jpg,.jpeg" required />
              <label className="check"><input type="checkbox" name="withInvoices" /> Send with invoices</label>
              <button className="btn sm primary"><Plus /> Add file</button>
            </form>
          </div>
          <AgreementsCard clientId={c.id} rows={agreementRows} connected={connected} />
          {canOpen(user, "finance") && <DirectDebitCard clientId={c.id} stripe={stripeOn} owner={user.role === "OWNER"} hasEmail={!!c.email} mandate={dd ? { status: dd.status, last4: dd.last4 ?? "", note: dd.note ?? "", url: dd.sessionUrl ?? "", expires: dd.sessionExpires ? dateTime(dd.sessionExpires) : "" } : null} />}
          {canOpen(user, "projects") && (
            <div className="card">
              <div className="card-head"><span className="h2">Projects</span><Link className="btn sm" href={`/projects/new?clientId=${c.id}`}><Plus /> Project</Link></div>
              {projects.length === 0 ? <div className="empty">No projects.</div> : projects.map((p) => (
                <Link key={p.id} href={`/projects/${p.id}`} className="row between" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                  <span>{p.name}</span><Status value={p.status} />
                </Link>
              ))}
            </div>
          )}
          {canOpen(user, "finance") && (
            <div className="card">
              <div className="card-head"><span className="h2">Invoices and quotes</span><Link className="btn sm" href={`/finance/invoices/new?clientId=${c.id}`}><Plus /> Invoice</Link></div>
              {invoices.length === 0 ? <div className="empty">None yet.</div> : invoices.map(({ i, total }) => (
                <Link key={i.id} href={`/finance/invoices/${i.id}`} className="row between" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                  <span className="mono">{i.number}</span><span className="muted">{date(i.issueDate)}</span><span>{money(total, i.currency || s.currency)}</span><Status value={i.status} />
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
