import "server-only";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { getSecret } from "./secrets";
import { getSettings } from "./settings";
import { sendMail } from "./mail";
import { logActivity } from "./log";
import { APP_NAME } from "./brand";

export type Channel = "telegram" | "whatsapp" | "email";

async function telegram(text: string) {
  const token = await getSecret("TELEGRAM_BOT_TOKEN"), chat = await getSecret("TELEGRAM_CHAT_ID");
  if (!token || !chat) throw new Error("Telegram bot token or chat ID missing");
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text: text.slice(0, 4000), disable_web_page_preview: true }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Telegram answered ${r.status}: ${(await r.text()).slice(0, 150)}`);
}

async function whatsapp(text: string) {
  const sid = await getSecret("TWILIO_ACCOUNT_SID"), tok = await getSecret("TWILIO_AUTH_TOKEN");
  const from = await getSecret("TWILIO_WHATSAPP_FROM"), to = await getSecret("WHATSAPP_TO");
  if (!sid || !tok || !from || !to) throw new Error("Twilio WhatsApp details missing");
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`${sid}:${tok}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ From: `whatsapp:${from.replace(/^whatsapp:/, "")}`, To: `whatsapp:${to.replace(/^whatsapp:/, "")}`, Body: text.slice(0, 1500) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Twilio answered ${r.status}: ${(await r.text()).slice(0, 150)}`);
}

/** The mailbox alerts are sent from: the one chosen in Settings, otherwise the first business mailbox, otherwise the owner's first mailbox. */
export async function alertSender() {
  const s = await getSettings();
  const all = await db.select().from(t.mailAccounts);
  const chosen = all.find((a) => a.id === s.alerts.emailFromAccountId);
  if (chosen) return chosen;
  const owners = (await db.select({ id: t.users.id }).from(t.users).where(eq(t.users.role, "OWNER"))).map((u) => u.id);
  return all.find((a) => a.scope === "BUSINESS") ?? all.find((a) => owners.includes(a.userId)) ?? null;
}

async function email(subject: string, text: string) {
  const s = await getSettings();
  if (!s.alerts.emailTo) throw new Error("Enter the address alerts should go to in Settings, Alerts");
  const acc = await alertSender();
  if (!acc) throw new Error("No mailbox is connected to send alerts from. Add one in Inbox, Mail accounts");
  await sendMail(acc, { to: s.alerts.emailTo, subject: `[Pearl OS] ${subject}`, text: `${text}\n\nSent automatically by Pearl OS.` }, { keepCopy: false, signature: null, fromName: APP_NAME });
}

/** Sends an alert to every channel switched on in Settings. Failures are logged, never thrown, so one broken channel cannot stop a routine. */
async function configured(c: Channel) {
  const s = await getSettings();
  if (c === "telegram") return !!(await getSecret("TELEGRAM_BOT_TOKEN")) && !!(await getSecret("TELEGRAM_CHAT_ID"));
  if (c === "whatsapp") return !!(await getSecret("TWILIO_ACCOUNT_SID")) && !!(await getSecret("TWILIO_AUTH_TOKEN")) && !!(await getSecret("WHATSAPP_TO"));
  return !!(s.alerts.emailTo && (await alertSender()));
}

export async function notify(subject: string, text: string, only?: Channel[]) {
  const s = await getSettings();
  const ready = { telegram: await configured("telegram"), whatsapp: await configured("whatsapp"), email: await configured("email") };
  // a channel that is switched on but not connected yet is skipped quietly
  const want = (c: Channel) => s.alerts[c] && ready[c] && (!only || only.includes(c));
  const results: Record<string, string> = {};
  const jobs: [Channel, () => Promise<void>][] = [
    ["telegram", () => telegram(`${subject}\n\n${text}`)],
    ["whatsapp", () => whatsapp(`*${subject}*\n\n${text}`)],
    ["email", () => email(subject, text)],
  ];
  await Promise.all(jobs.filter(([c]) => want(c)).map(async ([c, fn]) => {
    try { await fn(); results[c] = "sent"; } catch (e) { results[c] = (e as Error).message; }
  }));
  const failed = Object.entries(results).filter(([, v]) => v !== "sent");
  if (failed.length) await logActivity({ actorType: "SYSTEM", action: "alert_failed", entity: "settings", summary: `Alert "${subject}" failed on ${failed.map(([c]) => c).join(", ")}`, meta: results });
  return results;
}

export async function testChannel(c: Channel) {
  if (c === "telegram") await telegram("Pearl OS test: Telegram alerts work.");
  if (c === "whatsapp") await whatsapp("Pearl OS test: WhatsApp alerts work.");
  if (c === "email") await email("Pearl OS test alert", "Email alerts work.");
}

/** Finds the chat ID of whoever last messaged the bot, so the owner does not have to look it up. */
export async function findTelegramChat() {
  const token = await getSecret("TELEGRAM_BOT_TOKEN");
  if (!token) throw new Error("Save the bot token first");
  const r = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, { signal: AbortSignal.timeout(10000) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || "Telegram rejected the token");
  const last = [...(j.result ?? [])].reverse().find((u: { message?: { chat?: { id: number } } }) => u.message?.chat?.id);
  return last ? String(last.message.chat.id) : null;
}
