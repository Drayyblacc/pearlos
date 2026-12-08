import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { runAgent } from "@/lib/ai/agent";
import type { Provider } from "@/lib/ai/providers";

export const maxDuration = 600;

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user || !canOpen(user, "ai")) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const conversationId = typeof body?.conversationId === "string" ? body.conversationId : "";
  const text = typeof body?.text === "string" ? body.text : "";
  const provider = (["ollama", "anthropic", "openrouter", "gemini"] as const).find((p) => p === body?.provider) as Provider | undefined;
  const model = typeof body?.model === "string" ? body.model.slice(0, 120) : undefined;
  if (!conversationId || !text.trim()) return NextResponse.json({ error: "Empty message" }, { status: 400 });
  try {
    const msg = await runAgent({ user, conversationId, text: text.trim().slice(0, 20000), provider, model, voice: body?.voice === true });
    return NextResponse.json({ message: msg });
  } catch (e) {
    const msg = (e as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "Conversation not found." ? 404 : 500 });
  }
}
