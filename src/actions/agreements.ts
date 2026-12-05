"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { str } from "@/lib/format";
import { isPdf, sha256Hex } from "@/lib/signedcopy";
import { offerAgreement, recordUploadedSigned, withdrawAgreement } from "@/lib/agreements";
import { doorConfigured } from "@/lib/door";

export type AgreementState = { ok?: string; error?: string } | undefined;

async function pdfFrom(fd: FormData, field: string): Promise<{ bytes: Buffer; name: string } | string> {
  const f = fd.get(field);
  if (!(f instanceof File) || !f.size) return "Choose the PDF file.";
  if (f.size > 8_000_000) return "That file is over 8 MB. Save a smaller PDF.";
  const bytes = Buffer.from(await f.arrayBuffer());
  if (!(await isPdf(bytes))) return "That file is not a PDF that can be opened. Save the agreement as a PDF and choose that.";
  return { bytes, name: f.name.replace(/[\\/:*?"<>|\r\n]+/g, " ").slice(0, 160) };
}

/** Adds an agreement to a client as a draft. Nothing is offered or sent here. */
export async function addAgreement(_: AgreementState, fd: FormData): Promise<AgreementState> {
  const user = await requireUser("clients");
  const clientId = String(fd.get("clientId") ?? ""), title = str(fd.get("title"));
  if (!title) return { error: "Give the agreement a title, such as Website care plan agreement." };
  const file = await pdfFrom(fd, "file");
  if (typeof file === "string") return { error: file };
  const signer = str(fd.get("signerEmail"))?.toLowerCase() ?? null;
  if (signer && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signer)) return { error: "The signer's email address does not look right." };
  await db.insert(t.agreements).values({ clientId, title: title.slice(0, 160), summary: str(fd.get("summary"))?.slice(0, 500) ?? null, fileName: file.name, pdf: file.bytes.toString("base64"), sha256: sha256Hex(file.bytes), signerEmail: signer, createdBy: user.id });
  await logActivity({ userId: user.id, action: "create", entity: "client", entityId: clientId, summary: `${user.name} added the agreement "${title}" as a draft` });
  revalidatePath(`/clients/${clientId}`);
  return { ok: "Added as a draft. Offer it for signing when you are ready." };
}

export async function agreementAction(_: AgreementState, fd: FormData): Promise<AgreementState> {
  const user = await requireUser("clients");
  const id = String(fd.get("id") ?? ""), what = String(fd.get("do") ?? "");
  const [a] = await db.select({ id: t.agreements.id, clientId: t.agreements.clientId, title: t.agreements.title, status: t.agreements.status }).from(t.agreements).where(eq(t.agreements.id, id));
  if (!a) return { error: "That agreement no longer exists." };
  try {
    if (what === "offer") {
      if (!(await doorConfigured())) return { error: "The client app is not connected yet, so there is nowhere for the client to sign. Until it is, send the agreement yourself and use Record a signed copy when it comes back." };
      const r = await offerAgreement(id);
      await logActivity({ userId: user.id, action: "update", entity: "client", entityId: a.clientId, summary: `${user.name} offered the agreement "${a.title}" for signing` });
      revalidatePath(`/clients/${a.clientId}`);
      return { ok: r.drafted ? "Offered. The email asking the client to sign is waiting in Approvals." : "Offered. This client has no email address, so copy the signing link below and send it yourself." };
    }
    if (what === "withdraw") {
      await withdrawAgreement(id);
      await logActivity({ userId: user.id, action: "update", entity: "client", entityId: a.clientId, summary: `${user.name} withdrew the agreement "${a.title}"` });
      revalidatePath(`/clients/${a.clientId}`);
      return { ok: "Withdrawn. The signing link no longer works." };
    }
    if (what === "delete") {
      if (a.status === "offered") return { error: "Withdraw it first." };
      if (a.status === "signed" && user.role === "MEMBER") return { error: "Only the owner or an admin can delete a signed agreement." };
      await db.delete(t.agreements).where(eq(t.agreements.id, id));
      await logActivity({ userId: user.id, action: "delete", entity: "client", entityId: a.clientId, summary: `${user.name} deleted the ${a.status} agreement "${a.title}"` });
      revalidatePath(`/clients/${a.clientId}`);
      return { ok: "Deleted." };
    }
    if (what === "uploaded") {
      const signedBy = str(fd.get("signedBy"));
      if (!signedBy) return { error: "Type the name of the person who signed." };
      const file = await pdfFrom(fd, "file");
      if (typeof file === "string") return { error: file };
      await recordUploadedSigned(id, file.bytes, signedBy.slice(0, 120));
      await logActivity({ userId: user.id, action: "update", entity: "client", entityId: a.clientId, summary: `${user.name} recorded a signed copy of "${a.title}", signed by ${signedBy}` });
      revalidatePath(`/clients/${a.clientId}`);
      return { ok: "Recorded as signed. The signed copy is in this client's files." };
    }
  } catch (e) { return { error: (e as Error).message }; }
  return { error: "Nothing was done." };
}
