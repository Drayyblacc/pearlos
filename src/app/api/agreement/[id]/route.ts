import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";

/** Downloads an agreement: the file that was offered, or with ?copy=signed the signed copy. Staff with access to clients only. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireUser("clients");
  const { id } = await params;
  const signed = new URL(req.url).searchParams.get("copy") === "signed";
  const [a] = await db.select({ title: t.agreements.title, fileName: t.agreements.fileName, pdf: t.agreements.pdf, signedPdf: t.agreements.signedPdf }).from(t.agreements).where(eq(t.agreements.id, id));
  const data = a ? (signed ? a.signedPdf : a.pdf) : null;
  if (!a || !data) return new Response("Not found", { status: 404 });
  const name = (signed ? `Signed ${a.title}.pdf` : a.fileName).replace(/[^\w .()-]+/g, " ");
  return new Response(new Uint8Array(Buffer.from(data, "base64")), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}"`, "cache-control": "private, no-store" } });
}
