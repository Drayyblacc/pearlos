"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { getSettings, saveSettings } from "@/lib/settings";
import type { Provider } from "@/lib/ai/providers";
import { str, toNum } from "@/lib/format";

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
