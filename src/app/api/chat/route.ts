import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { runAgent } from "@/lib/ai/agent";
import type { Provider } from "@/lib/ai/providers";

export const maxDuration = 300;

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user || !canOpen(user, "ai")) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const { conversationId, text, provider, model } = (await req.json()) as { conversationId: string; text: string; provider?: Provider; model?: string };
  if (!text?.trim()) return NextResponse.json({ error: "Empty message" }, { status: 400 });
  try {
    const msg = await runAgent({ user, conversationId, text: text.trim().slice(0, 20000), provider, model });
    return NextResponse.json({ message: msg });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
