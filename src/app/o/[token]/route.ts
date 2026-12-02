import { recordOpen } from "@/lib/mailtrack";

// a one pixel transparent image
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/**
 * The only address meant to be reachable from the public internet. It always answers with the same image,
 * whether or not the token is real, and keeps nothing about who asked.
 */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await recordOpen(token.replace(/\.gif$/i, "")).catch(() => {});
  return new Response(GIF, { headers: { "content-type": "image/gif", "content-length": String(GIF.length), "cache-control": "no-store, max-age=0", "x-robots-tag": "noindex" } });
}
