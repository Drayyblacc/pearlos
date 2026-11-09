import "server-only";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";

export type AppSettings = {
  company: { name: string; email: string; phone: string; address: string; vatNumber: string; bankDetails: string };
  currency: string;
  invoicePrefix: string;
  monthlyTarget: number;
  aiMonthlyBudget: number;
  ai: {
    defaultProvider: "ollama" | "anthropic" | "openrouter";
    models: { ollama: string; anthropic: string; openrouter: string };
    enabled: { ollama: boolean; anthropic: boolean; openrouter: boolean };
    // more models people can pick per chat, besides the default one per provider
    extraModels: { ollama: string[]; anthropic: string[]; openrouter: string[] };
    // personal chats are forced onto the local model so private data never leaves the server
    personalLocalOnly: boolean;
    systemPrompt: string;
  };
};

export const DEFAULT_SETTINGS: AppSettings = {
  company: { name: "My Company", email: "", phone: "", address: "", vatNumber: "", bankDetails: "" },
  currency: "GBP",
  invoicePrefix: "INV",
  monthlyTarget: 10000,
  aiMonthlyBudget: 50,
  ai: {
    defaultProvider: "anthropic",
    models: {
      ollama: process.env.OLLAMA_MODEL || "qwen3:8b",
      anthropic: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
      openrouter: process.env.OPENROUTER_MODEL || "deepseek/deepseek-chat",
    },
    enabled: { ollama: true, anthropic: true, openrouter: true },
    extraModels: { ollama: [], anthropic: ["claude-haiku-5-5", "claude-opus-5-5"], openrouter: [] },
    personalLocalOnly: true,
    systemPrompt:
      "You are the operations assistant for this business. Be direct and accurate. Use the tools to read real data before answering questions about clients, projects, tasks or money. Never invent figures.",
  },
};

export async function getSettings(): Promise<AppSettings> {
  const [row] = await db.select().from(t.settings).where(eq(t.settings.key, "app"));
  const v = (row?.value ?? {}) as Partial<AppSettings>;
  return {
    ...DEFAULT_SETTINGS,
    ...v,
    company: { ...DEFAULT_SETTINGS.company, ...v.company },
    ai: {
      ...DEFAULT_SETTINGS.ai,
      ...v.ai,
      models: { ...DEFAULT_SETTINGS.ai.models, ...v.ai?.models },
      enabled: { ...DEFAULT_SETTINGS.ai.enabled, ...v.ai?.enabled },
      extraModels: { ...DEFAULT_SETTINGS.ai.extraModels, ...v.ai?.extraModels },
    },
  };
}

export async function saveSettings(s: AppSettings) {
  await db
    .insert(t.settings)
    .values({ key: "app", value: s })
    .onConflictDoUpdate({ target: t.settings.key, set: { value: s } });
}
