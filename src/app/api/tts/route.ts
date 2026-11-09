import { currentUser } from "@/lib/auth";

/** Text to speech through Fish Audio. Returns 204 when not configured so the browser voice is used instead. */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("Not allowed", { status: 403 });
  const key = process.env.FISH_AUDIO_API_KEY;
  if (!key) return new Response(null, { status: 204 });
  const { text, voice } = (await req.json()) as { text: string; voice?: string };
  const r = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", model: process.env.FISH_AUDIO_MODEL || "s1" },
    body: JSON.stringify({ text: text.slice(0, 3000), format: "mp3", ...(voice || process.env.FISH_AUDIO_VOICE_ID ? { reference_id: voice || process.env.FISH_AUDIO_VOICE_ID } : {}) }),
  });
  if (!r.ok) return new Response(null, { status: 204 });
  return new Response(r.body, { headers: { "content-type": "audio/mpeg" } });
}
