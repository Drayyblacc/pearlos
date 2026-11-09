import { currentUser } from "@/lib/auth";
import { getSecret } from "@/lib/secrets";

/** Text to speech through Fish Audio. Returns 204 when not configured so the browser voice is used instead. */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("Not allowed", { status: 403 });
  const key = await getSecret("FISH_AUDIO_API_KEY");
  const defaultVoice = await getSecret("FISH_AUDIO_VOICE_ID");
  if (!key) return new Response(null, { status: 204 });
  const { text, voice } = (await req.json()) as { text: string; voice?: string };
  const r = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", model: process.env.FISH_AUDIO_MODEL || "s1" },
    body: JSON.stringify({ text: text.slice(0, 3000), format: "mp3", ...(voice || defaultVoice ? { reference_id: voice || defaultVoice } : {}) }),
  });
  if (!r.ok) return new Response(null, { status: 204 });
  return new Response(r.body, { headers: { "content-type": "audio/mpeg" } });
}
