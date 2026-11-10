import { currentUser } from "@/lib/auth";
import { getSecret } from "@/lib/secrets";
import { canOpen } from "@/lib/permissions";

/** Text to speech through Fish Audio. Returns 204 when not configured so the browser voice is used instead. */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user || !canOpen(user, "ai")) return new Response("Not allowed", { status: 403 });
  const key = await getSecret("FISH_AUDIO_API_KEY");
  const defaultVoice = await getSecret("FISH_AUDIO_VOICE_ID");
  if (!key) return new Response(null, { status: 204 });
  const body = (await req.json().catch(() => null)) as { text?: unknown; voice?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text : "";
  const voice = typeof body?.voice === "string" && /^[\w-]{1,64}$/.test(body.voice) ? body.voice : undefined;
  if (!text.trim()) return new Response(null, { status: 204 });
  const r = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", model: process.env.FISH_AUDIO_MODEL || "s1" },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({ text: text.slice(0, 3000), format: "mp3", ...(voice || defaultVoice ? { reference_id: voice || defaultVoice } : {}) }),
  });
  if (!r.ok) return new Response(null, { status: 204 });
  return new Response(r.body, { headers: { "content-type": "audio/mpeg" } });
}
