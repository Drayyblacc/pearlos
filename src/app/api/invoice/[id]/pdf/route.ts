import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { invoicePdf } from "@/lib/pdf";

/** Downloads the invoice as a PDF made by the server, the same file that is attached to the invoice email. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user || !canOpen(user, "finance")) return new NextResponse("Not found", { status: 404 });
  try {
    const { file, name } = await invoicePdf((await params).id);
    return new NextResponse(new Uint8Array(file), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(name)}`, "cache-control": "no-store" } });
  } catch (e) {
    return new NextResponse(`${(e as Error).message}\n\nUntil that is fixed, open the invoice, press Print or PDF, and choose Save as PDF.`, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
}
