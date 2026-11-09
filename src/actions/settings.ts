"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { getSettings, saveSettings } from "@/lib/settings";
import type { Provider } from "@/lib/ai/providers";
import { str, toNum } from "@/lib/format";
import { SECRET_FIELDS, saveSecrets, getSecret, ollamaBase, type SecretName } from "@/lib/secrets";

export async function setDefaultProvider(fd: FormData) {
  const user = await requireUser("settings");
  const p = String(fd.get("provider")) as Provider;
  if (!["ollama", "anthropic", "openrouter"].includes(p)) return;
  const s = await getSettings();
  s.ai.defaultProvider = p;
  await saveSettings(s);
  await logActivity({ userId: user.id, action: "update", entity: "settings", summary: `Default AI switched to ${p}` });
  revalidatePath("/", "layout");
}

export async function saveSettingsAction(fd: FormData) {
  const user = await requireUser("settings");
  const s = await getSettings();
  s.company = {
    name: str(fd.get("company_name")) ?? s.company.name,
    email: str(fd.get("company_email")) ?? "",
    phone: str(fd.get("company_phone")) ?? "",
    address: str(fd.get("company_address")) ?? "",
    vatNumber: str(fd.get("company_vat")) ?? "",
    bankDetails: str(fd.get("company_bank")) ?? "",
  };
  s.currency = str(fd.get("currency")) ?? "GBP";
  s.invoicePrefix = str(fd.get("invoice_prefix")) ?? "INV";
  s.monthlyTarget = toNum(fd.get("monthly_target")) ?? s.monthlyTarget;
  s.aiMonthlyBudget = toNum(fd.get("ai_budget")) ?? s.aiMonthlyBudget;
  s.ai.defaultProvider = (str(fd.get("ai_default")) as Provider) ?? s.ai.defaultProvider;
  s.ai.models = {
    ollama: str(fd.get("model_ollama")) ?? s.ai.models.ollama,
    anthropic: str(fd.get("model_anthropic")) ?? s.ai.models.anthropic,
    openrouter: str(fd.get("model_openrouter")) ?? s.ai.models.openrouter,
  };
  s.ai.enabled = {
    ollama: fd.get("enable_ollama") === "on",
    anthropic: fd.get("enable_anthropic") === "on",
    openrouter: fd.get("enable_openrouter") === "on",
  };
  s.ai.personalLocalOnly = fd.get("personal_local") === "on";
  const list = (k: string) => String(fd.get(k) ?? "").split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
  s.ai.extraModels = { anthropic: list("extra_anthropic"), openrouter: list("extra_openrouter"), ollama: list("extra_ollama") };
  s.ai.systemPrompt = str(fd.get("system_prompt")) ?? s.ai.systemPrompt;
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
      const r = await fetch("https://api.anthropic.com/v1/models", { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" }, signal: AbortSignal.timeout(10000) });
      return r.ok ? { ok: "Claude API key works." } : { error: `Claude rejected the key (${r.status}).` };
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
    if (which === "fish") {
      const key = await getSecret("FISH_AUDIO_API_KEY");
      if (!key) return { error: "No Fish Audio key saved yet." };
      const r = await fetch("https://api.fish.audio/wallet/self/api-credit", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
      return r.ok ? { ok: "Fish Audio key works." } : { error: `Fish Audio answered ${r.status}. Check the key.` };
    }
    if (which === "google") {
      const ok = (await getSecret("GOOGLE_CLIENT_ID")) && (await getSecret("GOOGLE_CLIENT_SECRET"));
      return ok ? { ok: "Google details saved. Test them by opening Inbox and clicking Connect Gmail." } : { error: "Add both the client ID and the client secret." };
    }
    return { error: "Unknown connection." };
  } catch (e) {
    const msg = (e as Error).message;
    return { error: which === "ollama" ? "Local AI is not reachable. Open the Ollama app on this computer and try again." : `Could not reach the service: ${msg}` };
  }
}
