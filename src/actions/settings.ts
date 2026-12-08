"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { getSettings, saveSettings } from "@/lib/settings";
import { PROVIDER_IDS, type Provider } from "@/lib/ai/providers";
import { str, toNum } from "@/lib/format";
import { DEFAULT_BASE_RATES, readBaseRates } from "@/lib/latepay";
import { SECRET_FIELDS, saveSecrets, getSecret, ollamaBase, anthropicHeaders, type SecretName } from "@/lib/secrets";
import { findTelegramChat, testChannel } from "@/lib/notify";
import { testStripe } from "@/lib/stripe";
import { testTwentyi } from "@/lib/twentyi";

export async function setDefaultProvider(fd: FormData) {
  const user = await requireUser("settings");
  const p = String(fd.get("provider")) as Provider;
  if (!(PROVIDER_IDS as readonly string[]).includes(p)) return;
  const s = await getSettings();
  s.ai.defaultProvider = p;
  await saveSettings(s);
  await logActivity({ userId: user.id, action: "update", entity: "settings", summary: `Default AI switched to ${p}` });
  revalidatePath("/", "layout");
}

export async function saveSettingsAction(fd: FormData) {
  const user = await requireUser("settings");
  const s = await getSettings();
  // the logo printed on invoices: kept inside the settings so it travels with every backup
  let logo = fd.get("company_logo_remove") === "on" ? "" : s.company.logo;
  const file = fd.get("company_logo");
  if (file instanceof File && file.size > 0 && file.size <= 600_000 && /^image\/(png|jpeg|webp)$/.test(file.type)) {
    logo = `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`;
  }
  s.company = {
    name: str(fd.get("company_name")) ?? s.company.name,
    email: str(fd.get("company_email")) ?? "",
    phone: str(fd.get("company_phone")) ?? "",
    address: str(fd.get("company_address")) ?? "",
    vatNumber: str(fd.get("company_vat")) ?? "",
    bankDetails: str(fd.get("company_bank")) ?? "",
    number: str(fd.get("company_number")) ?? "",
    registeredIn: str(fd.get("company_registered_in")) ?? "",
    website: str(fd.get("company_website")) ?? "",
    logo,
    bank: { payee: str(fd.get("bank_payee")) ?? "", name: str(fd.get("bank_name")) ?? "", sortCode: str(fd.get("bank_sort")) ?? "", account: (str(fd.get("bank_account")) ?? "").replace(/\s+/g, "") },
    accounts: { name: str(fd.get("accounts_name")) ?? "", email: str(fd.get("accounts_email")) ?? "", phone: str(fd.get("accounts_phone")) ?? "", clientArea: str(fd.get("accounts_area")) ?? "" },
    invoiceTerms: str(fd.get("invoice_terms")) ?? "",
  };
  s.invoiceStartAt = Math.max(1, Math.floor(toNum(fd.get("invoice_start")) ?? 1));
  // lines that cannot be read are dropped; the box shows what was kept after saving
  if (fd.has("base_rates")) { const r = readBaseRates(String(fd.get("base_rates") ?? "")); s.latePayment = { rates: r.rates.length ? r.rates : DEFAULT_BASE_RATES }; }
  s.currency = str(fd.get("currency")) ?? "GBP";
  s.invoicePrefix = str(fd.get("invoice_prefix")) ?? "INV";
  s.monthlyTarget = toNum(fd.get("monthly_target")) ?? s.monthlyTarget;
  s.aiMonthlyBudget = toNum(fd.get("ai_budget")) ?? 0;
  s.aiDailyBudget = toNum(fd.get("ai_budget_day")) ?? 0;
  s.aiWeeklyBudget = toNum(fd.get("ai_budget_week")) ?? 0;
  const wanted = str(fd.get("ai_default"));
  if (wanted && (PROVIDER_IDS as readonly string[]).includes(wanted)) s.ai.defaultProvider = wanted as Provider;
  s.ai.models = {
    ollama: str(fd.get("model_ollama")) ?? s.ai.models.ollama,
    anthropic: str(fd.get("model_anthropic")) ?? s.ai.models.anthropic,
    openrouter: str(fd.get("model_openrouter")) ?? s.ai.models.openrouter,
    gemini: str(fd.get("model_gemini"))?.replace(/^models\//, "") ?? s.ai.models.gemini,
  };
  s.ai.enabled = {
    ollama: fd.get("enable_ollama") === "on",
    anthropic: fd.get("enable_anthropic") === "on",
    openrouter: fd.get("enable_openrouter") === "on",
    gemini: fd.get("enable_gemini") === "on",
  };
  s.ai.personalLocalOnly = fd.get("personal_local") === "on";
  const list = (k: string) => String(fd.get(k) ?? "").split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
  s.ai.extraModels = { anthropic: list("extra_anthropic"), openrouter: list("extra_openrouter"), ollama: list("extra_ollama"), gemini: list("extra_gemini").map((m) => m.replace(/^models\//, "")) };
  s.ai.systemPrompt = str(fd.get("system_prompt")) ?? s.ai.systemPrompt;
  s.alerts = {
    telegram: fd.get("alert_telegram") === "on", whatsapp: fd.get("alert_whatsapp") === "on", email: fd.get("alert_email") === "on",
    emailTo: str(fd.get("alert_email_to")) ?? "", emailFromAccountId: str(fd.get("alert_email_from")) ?? "",
  };
  const ap = str(fd.get("agent_model")) ?? "";
  s.agent = {
    instructions: str(fd.get("agent_instructions")) ?? s.agent.instructions,
    defaultSendAccountId: str(fd.get("agent_send_from")) ?? "",
    provider: (ap.split("::")[0] || "") as typeof s.agent.provider, model: ap.split("::")[1] ?? "",
    alertOn: (str(fd.get("agent_alert_on")) ?? "all") as typeof s.agent.alertOn,
  };
  await saveSettings(s);
  await logActivity({ userId: user.id, action: "update", entity: "settings", summary: "Settings updated" });
  revalidatePath("/", "layout");
}

/* ---------------- connections (API keys) ---------------- */

export type ConnState = { ok?: string; error?: string } | undefined;

export async function saveConnections(_: ConnState, fd: FormData): Promise<ConnState> {
  const user = await requireUser("settings");
  const changes: Partial<Record<SecretName, string | null>> = {};
  const changed: string[] = [];
  for (const k of Object.keys(SECRET_FIELDS) as SecretName[]) {
    const v = String(fd.get(k) ?? "").trim();
    if (fd.get(`remove_${k}`) === "on") { changes[k] = null; changed.push(`removed ${SECRET_FIELDS[k].label}`); }
    else if (v) { changes[k] = v; changed.push(`updated ${SECRET_FIELDS[k].label}`); }
  }
  if (!changed.length) return { error: "Nothing to save. Paste a key in a field first." };
  await saveSecrets(changes);
  await logActivity({ userId: user.id, action: "update", entity: "settings", summary: `${user.name} ${changed.join(", ")}` });
  revalidatePath("/", "layout");
  return { ok: `Saved: ${changed.join(", ")}.` };
}

export async function testConnection(_: ConnState, fd: FormData): Promise<ConnState> {
  await requireUser("settings");
  const which = String(fd.get("which"));
  try {
    if (which === "anthropic") {
      const key = await getSecret("ANTHROPIC_API_KEY");
      if (!key) return { error: "No Claude key saved yet." };
      if (/\s/.test(key) || !key.startsWith("sk-ant-")) return { error: "That does not look like a Claude API key. It should start with sk-ant- and have no spaces or line breaks. Copy it again from console.anthropic.com, API Keys." };
      // a real one-word request, so a key with no credit behind it is caught here and not later in a chat
      const s = await getSettings();
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", headers: await anthropicHeaders(key),
        body: JSON.stringify({ model: s.ai.models.anthropic, max_tokens: 5, messages: [{ role: "user", content: "Say ok" }] }), signal: AbortSignal.timeout(20000),
      });
      if (r.ok) return { ok: `Claude API key works with ${s.ai.models.anthropic}.` };
      const j = (await r.json().catch(() => null)) as { error?: { type?: string; message?: string } } | null;
      const why = (j?.error?.message ?? "").slice(0, 200);
      if (r.status === 401) return { error: "Claude did not accept the key. Create a new key in the Console and paste it again." };
      if (/workspace/i.test(why)) return { error: "The key is right, but it is not tied to a workspace. Either create a new key in the Console and choose a workspace for it (the simplest fix), or paste your workspace ID into the Claude workspace ID box here and save." };
      if (/credit balance/i.test(why)) return { error: "The key is right, but its organization has no API credit. Check the balance at platform.claude.com/settings/billing, and that the key was created in the organization linked to your plan." };
      if (r.status === 404 || /model/i.test(why)) return { error: `The key works, but the model "${s.ai.models.anthropic}" is not available to it. Change the Claude model under AI models below. Claude said: ${why}` };
      if (r.status === 429) return { error: `The key works, but Claude says the limit is reached: ${why}` };
      return { error: `Claude answered ${r.status}: ${why || "no reason given"}` };
    }
    if (which === "gemini") {
      if (!(await getSecret("GEMINI_API_KEY"))) return { error: "No Gemini key saved yet." };
      const { geminiModels, chat } = await import("@/lib/ai/providers");
      const have = await geminiModels();
      const s = await getSettings();
      const mine = s.ai.models.gemini;
      const some = have.slice(0, 8).join(", ");
      if (have.length && !have.includes(mine)) return { error: `The key works, but it cannot use "${mine}", the Gemini model chosen under AI below. It can use: ${some}. Put one of those in the Gemini model box and save.` };
      // one real word back, so a key with no allowance left is caught here and not later in a chat
      await chat({ provider: "gemini", model: mine, system: "Reply with the single word OK.", turns: [{ role: "user", content: "Say OK." }], tools: [], signal: AbortSignal.timeout(30000) });
      return { ok: `Gemini key works and ${mine} answered.${have.length ? ` This key can also use: ${have.filter((m) => m !== mine).slice(0, 6).join(", ")}.` : ""}` };
    }
    if (which === "openrouter") {
      const key = await getSecret("OPENROUTER_API_KEY");
      if (!key) return { error: "No OpenRouter key saved yet." };
      const r = await fetch("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
      return r.ok ? { ok: "OpenRouter key works." } : { error: `OpenRouter rejected the key (${r.status}).` };
    }
    if (which === "ollama") {
      const r = await fetch(`${await ollamaBase()}/api/tags`, { signal: AbortSignal.timeout(4000) });
      const j = r.ok ? await r.json() : null;
      const names = (j?.models ?? []).map((m: { name: string }) => m.name);
      return names.length ? { ok: `Local AI is running with: ${names.join(", ")}.` } : { error: "Local AI is running but has no models. In Terminal run: ollama pull qwen3:8b" };
    }
    if (which === "stt") {
      const key = await getSecret("GROQ_API_KEY");
      if (!key) return { error: "No Groq key saved yet." };
      const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
      return r.ok ? { ok: "Groq key works. Voice typing is ready in every browser." } : { error: `Groq did not accept the key (${r.status}).` };
    }
    if (which === "fish") {
      const key = await getSecret("FISH_AUDIO_API_KEY");
      if (!key) return { error: "No Fish Audio key saved yet." };
      const r = await fetch("https://api.fish.audio/wallet/self/api-credit", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
      return r.ok ? { ok: "Fish Audio key works." } : { error: `Fish Audio answered ${r.status}. Check the key.` };
    }
    if (which === "telegram") {
      if (!(await getSecret("TELEGRAM_BOT_TOKEN"))) return { error: "Save the bot token first." };
      if (!(await getSecret("TELEGRAM_CHAT_ID"))) {
        const chatId = await findTelegramChat();
        if (!chatId) return { error: "Send any message to your bot in Telegram first, then press Test again." };
        await saveSecrets({ TELEGRAM_CHAT_ID: chatId });
      }
      await testChannel("telegram");
      return { ok: "Test message sent to your Telegram." };
    }
    if (which === "whatsapp") { await testChannel("whatsapp"); return { ok: "Test message sent to your WhatsApp." }; }
    if (which === "stripe") { await testStripe(); return { ok: "Stripe key works." }; }
    if (which === "clientapp") {
      const { callDoor } = await import("@/lib/door");
      const r = await callDoor<{ now: string }>("ping", {});
      return { ok: `Connected. The client app answered, schema ${r.schemaVersion}.` };
    }
    if (which === "leads") {
      const url = (await getSecret("SUPABASE_URL"))?.replace(/\/$/, ""), key = await getSecret("SUPABASE_SERVICE_KEY");
      if (!url || !key) return { error: "Add the project address and the secret key." };
      const r = await fetch(`${url}/rest/v1/leads?select=*&limit=1`, { headers: { apikey: key, authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
      return r.ok ? { ok: "Connected. Website leads can be read." } : { error: `Supabase answered ${r.status}: ${(await r.text()).slice(0, 120)}` };
    }
    if (which === "web") {
      const { webSearch } = await import("@/lib/web");
      const r = await webSearch("Leeds weather today", 3);
      return { ok: `Web search works: ${r.length} results.` };
    }
    if (which === "firecrawl") {
      const { testFirecrawl } = await import("@/lib/web");
      const title = await testFirecrawl();
      return { ok: `Firecrawl works: read "${title}".` };
    }
    if (which === "twentyi") { const n = await testTwentyi(); return { ok: `Connected to 20i: ${n} hosting packages found.` }; }
    if (which === "google") {
      const ok = (await getSecret("GOOGLE_CLIENT_ID")) && (await getSecret("GOOGLE_CLIENT_SECRET"));
      return ok ? { ok: "Google details saved. Test them under Inbox, Add or manage, with Continue with Google." } : { error: "Add both the client ID and the client secret." };
    }
    return { error: "Unknown connection." };
  } catch (e) {
    const msg = (e as Error).message;
    // the door's own messages already say what went wrong and where
    if (which === "clientapp") return { error: msg };
    return { error: which === "ollama" ? "Local AI is not reachable. Open the Ollama app on this computer and try again." : `Could not reach the service: ${msg}` };
  }
}

export async function testAlerts(): Promise<ConnState> {
  await requireUser("settings");
  const { notify } = await import("@/lib/notify");
  const r = await notify("Pearl OS test alert", "If you can read this, alerts on this channel work.");
  const entries = Object.entries(r);
  if (!entries.length) return { error: "No channel is both switched on and connected. Connect one under Connections, tick it here and save." };
  const bad = entries.filter(([, v]) => v !== "sent");
  return bad.length ? { error: bad.map(([c, v]) => `${c}: ${v}`).join("; ") + (entries.length > bad.length ? `. Worked: ${entries.filter(([, v]) => v === "sent").map(([c]) => c).join(", ")}` : "") } : { ok: `Sent to ${entries.map(([c]) => c).join(", ")}.` };
}
