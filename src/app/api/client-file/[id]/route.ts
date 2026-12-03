import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { currentUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user || !canOpen(user, "clients")) return new NextResponse("Not found", { status: 404 });
  const [f] = await db.select().from(t.clientFiles).where(eq(t.clientFiles.id, (await params).id));
  if (!f) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(Buffer.from(f.data, "base64")), { headers: { "content-type": f.mime, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
