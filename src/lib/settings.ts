import "server-only";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";

export type AppSettings = {
  company: {
    name: string; email: string; phone: string; address: string; vatNumber: string; bankDetails: string;
    // what the printed invoice needs beyond the basics
    number: string; registeredIn: string; website: string; logo: string;
    bank: { payee: string; name: string; sortCode: string; account: string };
    accounts: { name: string; email: string; phone: string; clientArea: string };
    // printed in bold under the notes of each new invoice unless removed on that invoice
    invoiceTerms: string;
  };
  // the lowest number the next invoice of the year may take, for carrying on a sequence begun elsewhere
  invoiceStartAt?: number;
  currency: string;
  invoicePrefix: string;
  monthlyTarget: number;
  aiMonthlyBudget: number;
  aiDailyBudget: number; // 0 means no daily team limit
  aiWeeklyBudget: number;
  prospecting: { queries: string[]; perRun: number; offer: string; exclude: string[] };
  alerts: { telegram: boolean; whatsapp: boolean; email: boolean; emailTo: string; emailFromAccountId: string };
  // a second computer that receives a copy of each nightly backup, as user@computer:folder
  backup?: { copyTo: string };
  // an outside watcher that is pinged every five minutes; it raises the alarm when the pings stop
  system?: { heartbeatUrl: string };
  // the public address the "was it opened" image is loaded from; empty means opens are not recorded
  mail?: { trackBase: string };
  // Bank of England base rate for each half year, used for statutory late payment interest
  latePayment?: { rates: { from: string; base: number }[] };
  agent: {
    // instructions the inbox agent follows when it sorts mail and drafts replies
    instructions: string;
    // used for website leads and invoice emails, which do not arrive through a mailbox
    defaultSendAccountId: string;
    provider: "" | "ollama" | "anthropic" | "openrouter" | "gemini";
    model: string;
    alertOn: "all" | "high" | "none";
  };
  ai: {
    defaultProvider: "ollama" | "anthropic" | "openrouter" | "gemini";
    models: { ollama: string; anthropic: string; openrouter: string; gemini: string };
    enabled: { ollama: boolean; anthropic: boolean; openrouter: boolean; gemini: boolean };
    // more models people can pick per chat, besides the default one per provider
    extraModels: { ollama: string[]; anthropic: string[]; openrouter: string[]; gemini: string[] };
    // personal chats are forced onto the local model so private data never leaves the server
    personalLocalOnly: boolean;
    systemPrompt: string;
  };
};

export const DEFAULT_SETTINGS: AppSettings = {
  company: {
    name: "My Company", email: "", phone: "", address: "", vatNumber: "", bankDetails: "",
    number: "", registeredIn: "England and Wales", website: "", logo: "",
    bank: { payee: "", name: "", sortCode: "", account: "" },
    accounts: { name: "", email: "", phone: "", clientArea: "" },
    invoiceTerms: "",
  },
  currency: "GBP",
  invoicePrefix: "INV",
  monthlyTarget: 10000,
  aiMonthlyBudget: 50,
  aiDailyBudget: 0,
  aiWeeklyBudget: 0,
  prospecting: {
    queries: [],
    perRun: 5,
    offer: "We build fast, mobile friendly websites and handle hosting, email and IT for small businesses, with free migration from your current host.",
    exclude: [],
  },
  alerts: { telegram: true, whatsapp: true, email: true, emailTo: "", emailFromAccountId: "" },
  agent: {
    instructions:
      "Reply as the business, warm and brief, in British English. Answer what was asked using only the prices and facts in the notes. If a price or fact is not in the notes, say we will confirm it and do not guess. Offer a short call when the request is a new project. Never promise dates, discounts or refunds.",
    defaultSendAccountId: "",
    provider: "",
    model: "",
    alertOn: "all",
  },
  ai: {
    defaultProvider: "anthropic",
    models: {
      ollama: process.env.OLLAMA_MODEL || "qwen3:8b",
      anthropic: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
      openrouter: process.env.OPENROUTER_MODEL || "deepseek/deepseek-chat",
      gemini: process.env.GEMINI_MODEL || "gemini-3.8-flash",
    },
    enabled: { ollama: true, anthropic: true, openrouter: true, gemini: true },
    extraModels: { ollama: [], anthropic: ["claude-haiku-5-5", "claude-opus-5-5"], openrouter: [], gemini: [] },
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
    company: {
      ...DEFAULT_SETTINGS.company, ...v.company,
      bank: { ...DEFAULT_SETTINGS.company.bank, ...v.company?.bank },
      accounts: { ...DEFAULT_SETTINGS.company.accounts, ...v.company?.accounts },
    },
    alerts: { ...DEFAULT_SETTINGS.alerts, ...v.alerts },
    prospecting: { ...DEFAULT_SETTINGS.prospecting, ...v.prospecting },
    agent: { ...DEFAULT_SETTINGS.agent, ...v.agent },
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
