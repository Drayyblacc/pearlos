import { currentUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { getAttachment, mailAccountFor } from "@/lib/mail";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user || !canOpen(user, "inbox")) return new Response("Not allowed", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const acc = await mailAccountFor(user.id, sp.get("acc") ?? "");
  if (!acc) return new Response("Not found", { status: 404 });
  const att = await getAttachment(acc, sp.get("folder") ?? "INBOX", Number(sp.get("uid")), Number(sp.get("i")));
  if (!att) return new Response("Not found", { status: 404 });
  // always a download, never shown in the page, and with a type the browser cannot run
  const name = att.filename.replace(/[\r\n"\\/]/g, "_").slice(0, 150) || "attachment";
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(att.contentType ?? "") && !/html|xml|svg|javascript/i.test(att.contentType) ? att.contentType : "application/octet-stream";
  return new Response(new Uint8Array(att.content), {
    headers: {
      "content-type": type,
      "content-disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, no-store",
    },
  });
}
