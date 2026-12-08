import "server-only";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { decrypt, encrypt } from "./crypto";

/** Connection keys the owner manages inside Settings. Stored encrypted; a value in the server environment is used as a fallback. */
export const SECRET_FIELDS = {
  ANTHROPIC_API_KEY: { label: "Claude API key", group: "anthropic", hint: "console.anthropic.com, API Keys" },
  ANTHROPIC_WORKSPACE_ID: { label: "Claude workspace ID", group: "anthropic", hint: "Optional. Only needed if your key is not tied to a workspace. Console, Settings, Workspaces (starts with wrkspc_)" },
  OPENROUTER_API_KEY: { label: "OpenRouter API key", group: "openrouter", hint: "openrouter.ai/keys" },
  GEMINI_API_KEY: { label: "Gemini API key", group: "gemini", hint: "aistudio.google.com, Get API key" },
  OLLAMA_URL: { label: "Local AI address", group: "ollama", hint: "Leave empty for this computer (http://localhost:11434)" },
  FISH_AUDIO_API_KEY: { label: "Fish Audio API key", group: "fish", hint: "fish.audio, API keys" },
  FISH_AUDIO_VOICE_ID: { label: "Fish Audio voice ID", group: "fish", hint: "Optional, the voice to use" },
  GROQ_API_KEY: { label: "Groq API key (voice typing)", group: "stt", hint: "console.groq.com, API Keys. Free tier. Turns your speech into text in any browser" },
  GOOGLE_CLIENT_ID: { label: "Google OAuth client ID", group: "google", hint: "console.cloud.google.com, Credentials" },
  GOOGLE_CLIENT_SECRET: { label: "Google OAuth client secret", group: "google", hint: "Same place as the client ID" },
  TELEGRAM_BOT_TOKEN: { label: "Telegram bot token", group: "telegram", hint: "Message @BotFather, /newbot" },
  TELEGRAM_CHAT_ID: { label: "Telegram chat ID", group: "telegram", hint: "Message your bot, then press Test to find it" },
  TWILIO_ACCOUNT_SID: { label: "Twilio account SID", group: "whatsapp", hint: "console.twilio.com" },
  TWILIO_AUTH_TOKEN: { label: "Twilio auth token", group: "whatsapp", hint: "console.twilio.com" },
  TWILIO_WHATSAPP_FROM: { label: "WhatsApp sender number", group: "whatsapp", hint: "Twilio WhatsApp number, e.g. +14155238886" },
  WHATSAPP_TO: { label: "Your WhatsApp number", group: "whatsapp", hint: "With country code, e.g. +447..." },
  STRIPE_SECRET_KEY: { label: "Stripe secret key", group: "stripe", hint: "dashboard.stripe.com, Developers, API keys (sk_live or sk_test)" },
  SUPABASE_URL: { label: "Supabase project address", group: "leads", hint: "e.g. https://xxxx.supabase.co" },
  SUPABASE_SERVICE_KEY: { label: "Supabase secret key", group: "leads", hint: "Project settings, API keys, secret key (reads the leads table)" },
  PEARL_DOOR_URL: { label: "Client app door address", group: "clientapp", hint: "The address of the pearl function, e.g. https://xxxx.supabase.co/functions/v1/pearl" },
  PEARL_DOOR_SECRET: { label: "Door secret", group: "clientapp", hint: "The same long random value you set as PEARL_DOOR_SECRET on the function. At least 32 characters" },
  TWENTYI_API_KEY: { label: "20i general API key", group: "twentyi", hint: "20i reseller panel, Reseller API" },
  BRAVE_API_KEY: { label: "Brave Search API key", group: "web", hint: "api-dashboard.search.brave.com (free tier)" },
  TAVILY_API_KEY: { label: "Tavily API key", group: "web", hint: "tavily.com (free tier); used if no Brave key" },
  FIRECRAWL_API_KEY: { label: "Firecrawl API key", group: "firecrawl", hint: "firecrawl.dev, Dashboard, API keys (fc-...)" },
  FIRECRAWL_URL: { label: "Firecrawl address", group: "firecrawl", hint: "Leave empty for firecrawl.dev; set it only if you host Firecrawl yourself" },
  LEAKCHECK_API_KEY: { label: "LeakCheck API key", group: "privacy", hint: "Optional, about $9.99 a month at leakcheck.io. The free version says which breaches you are in; a key is the only way to see the actual leaked passwords, phone numbers and addresses" },
  HIBP_API_KEY: { label: "Have I Been Pwned API key", group: "privacy", hint: "Optional. haveibeenpwned.com/API/Key, about £3.50 a month. Without it the free breach sources are used, which are slower and give less detail" },
} as const;
export type SecretName = keyof typeof SECRET_FIELDS;
const PLAIN: SecretName[] = ["ANTHROPIC_WORKSPACE_ID", "OLLAMA_URL", "FISH_AUDIO_VOICE_ID", "TELEGRAM_CHAT_ID", "TWILIO_WHATSAPP_FROM", "WHATSAPP_TO", "SUPABASE_URL", "FIRECRAWL_URL", "PEARL_DOOR_URL"]; // not sensitive, may be shown in full

let cache: { at: number; values: Partial<Record<SecretName, string>> } | null = null;

async function load() {
  if (cache && Date.now() - cache.at < 5000) return cache.values;
  const [row] = await db.select().from(t.settings).where(eq(t.settings.key, "secrets"));
  const stored = (row?.value ?? {}) as Record<string, string>;
  const values: Partial<Record<SecretName, string>> = {};
  for (const k of Object.keys(SECRET_FIELDS) as SecretName[]) {
    if (stored[k]) {
      try { values[k] = decrypt(stored[k]); } catch { /* key was encrypted with another secret, ignore */ }
    }
  }
  cache = { at: Date.now(), values };
  return values;
}

export async function getSecret(name: SecretName): Promise<string | undefined> {
  return (await load())[name] || process.env[name] || undefined;
}

/** What Settings may show: never the value, only whether it is set, where it comes from, and the last 4 characters. */
export async function secretStatus() {
  const vals = await load();
  return Object.fromEntries((Object.keys(SECRET_FIELDS) as SecretName[]).map((k) => {
    const v = vals[k] || process.env[k];
    const source = vals[k] ? "app" : process.env[k] ? "server file" : null;
    return [k, { set: !!v, source, preview: v ? (PLAIN.includes(k) ? v : `••••${v.slice(-4)}`) : "" }];
  })) as Record<SecretName, { set: boolean; source: string | null; preview: string }>;
}

export async function saveSecrets(changes: Partial<Record<SecretName, string | null>>) {
  const [row] = await db.select().from(t.settings).where(eq(t.settings.key, "secrets"));
  const stored = { ...((row?.value ?? {}) as Record<string, string>) };
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) delete stored[k];
    else if (v) stored[k] = encrypt(v);
  }
  await db.insert(t.settings).values({ key: "secrets", value: stored }).onConflictDoUpdate({ target: t.settings.key, set: { value: stored } });
  cache = null;
}

export const ollamaBase = async () => ((await getSecret("OLLAMA_URL")) || "http://localhost:11434").replace(/\/$/, "");

/** Headers for every Claude API request. The workspace header is only sent when one is saved. */
export async function anthropicHeaders(key: string): Promise<Record<string, string>> {
  const ws = (await getSecret("ANTHROPIC_WORKSPACE_ID"))?.trim();
  return { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01", ...(ws && /^[\w-]{1,100}$/.test(ws) ? { "anthropic-workspace-id": ws } : {}) };
}
