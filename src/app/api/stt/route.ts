import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { getSecret } from "@/lib/secrets";

export const maxDuration = 60;

/** Speech to text for browsers with no voice typing of their own (Brave, Firefox, Arc). The recording goes to Groq and is not kept. */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user || !canOpen(user, "ai")) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const key = await getSecret("GROQ_API_KEY");
  if (!key) return NextResponse.json({ error: "not_configured" }, { status: 409 });
  const type = (req.headers.get("content-type") ?? "audio/webm").split(";")[0];
  if (!/^audio\/(webm|mp4|ogg|wav|mpeg|x-m4a|m4a)$/.test(type)) return NextResponse.json({ error: "Unsupported audio" }, { status: 415 });
  const audio = await req.arrayBuffer();
  if (audio.byteLength < 800) return NextResponse.json({ text: "" });
  if (audio.byteLength > 12 * 1024 * 1024) return NextResponse.json({ error: "That recording is too long." }, { status: 413 });
  const ext = type.includes("mp4") || type.includes("m4a") ? "m4a" : type.includes("ogg") ? "ogg" : type.includes("wav") ? "wav" : type.includes("mpeg") ? "mp3" : "webm";
  const form = new FormData();
  form.append("file", new Blob([audio], { type }), `speech.${ext}`);
  form.append("model", "whisper-large-v3-turbo");
  form.append("language", "en");
  form.append("response_format", "json");
  form.append("temperature", "0");
  try {
    // PEARL_STT_BASE exists only for automated tests; never set it on a server
    const r = await fetch(`${process.env.PEARL_STT_BASE || "https://api.groq.com/openai/v1"}/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(45000) });
    const j = (await r.json().catch(() => null)) as { text?: string; error?: { message?: string } } | null;
    if (!r.ok) return NextResponse.json({ error: r.status === 401 ? "Groq did not accept the key. Check it in Settings, Connections." : r.status === 429 ? "Groq's free limit is reached for now. Try again in a minute." : `Voice typing failed: ${(j?.error?.message ?? String(r.status)).slice(0, 160)}` }, { status: 502 });
    // Whisper writes these when it is handed silence
    const text = (j?.text ?? "").trim();
    const junk = /^(thank you\.?|thanks for watching\.?|you\.?|\.|bye\.?|\[.*\]|\(.*\))$/i.test(text);
    return NextResponse.json({ text: junk ? "" : text });
  } catch (e) {
    return NextResponse.json({ error: `Voice typing could not reach Groq: ${(e as Error).message}` }, { status: 502 });
  }
}
