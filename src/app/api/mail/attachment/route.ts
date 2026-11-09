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
  return new Response(new Uint8Array(att.content), {
    headers: {
      "content-type": att.contentType || "application/octet-stream",
      "content-disposition": `attachment; filename="${att.filename.replace(/"/g, "")}"`,
      "x-content-type-options": "nosniff",
    },
  });
}
