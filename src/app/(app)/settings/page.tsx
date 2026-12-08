import { requireUser } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import { DEFAULT_BASE_RATES, baseRatesText } from "@/lib/latepay";
import { getSettings } from "@/lib/settings";
import { saveSettingsAction } from "@/actions/settings";
import { ollamaModels } from "@/lib/ai/providers";
import { SECRET_FIELDS, secretStatus, type SecretName } from "@/lib/secrets";
import { Connections, TestAlert } from "@/components/Connections";
import { myMailAccounts } from "@/lib/mail";
import { modelOptions } from "@/lib/chatdata";
import { PageHead, Field } from "@/components/ui";
import { OwnPasswordForm } from "@/components/TeamForms";
import { TwoStep } from "@/components/TwoStep";
import { BackupCard } from "@/components/BackupCard";
import { backupDir, listBackups } from "@/lib/backup";
import { db, t } from "@/db";
import { eq } from "drizzle-orm";
import { dateTime } from "@/lib/format";

export default async function SettingsPage() {
  const user = await requireUser("settings");
  const s = await getSettings();
  const local = await ollamaModels();
  const status = await secretStatus();
  const boxes = (await myMailAccounts(user)).map((a) => ({ id: a.id, email: a.email })); // never other people's personal mailboxes
  const models = await modelOptions((["ollama", "anthropic", "openrouter", "gemini"] as const).filter((p) => s.ai.enabled[p]));
  const appUrl = process.env.APP_URL ?? "";
  const backups = user.role === "OWNER" ? (await listBackups()).slice(0, 5).map((b) => ({ name: b.name, size: b.size > 1e6 ? `${(b.size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b.size / 1e3))} KB`, when: dateTime(b.at) })) : [];
  const [backupRun] = user.role === "OWNER" ? await db.select().from(t.routines).where(eq(t.routines.key, "backup")) : [];
  const f = (n: SecretName, secret = true) => ({ name: n, label: SECRET_FIELDS[n].label, hint: SECRET_FIELDS[n].hint, secret, status: status[n] });
  const groups = [
    { id: "anthropic", title: "Claude (paid)", note: "Best quality. Pay per use.", fields: [f("ANTHROPIC_API_KEY"), f("ANTHROPIC_WORKSPACE_ID", false)] },
    { id: "openrouter", title: "OpenRouter (paid and free)", note: "One key for many models, including free ones whose names end in :free.", fields: [f("OPENROUTER_API_KEY")] },
    { id: "gemini", title: "Gemini (Google)", note: "Google's models, straight from Google. Use a key from a project with billing switched on: Google says what is sent on a free key is used to improve its products, and what is sent on a paid key is not. Client emails and queries should never go through a free key.", fields: [f("GEMINI_API_KEY")] },
    { id: "ollama", title: "Local AI (free)", note: `Runs on this computer through the Ollama app. ${local.length ? `Installed: ${local.join(", ")}.` : "No models installed yet: in Terminal run ollama pull qwen3:8b"}`, fields: [f("OLLAMA_URL", false)] },
    { id: "stt", title: "Voice typing (Groq)", note: "Needed for talking to the assistant in Brave, Firefox and Arc, which have no voice typing of their own. Chrome, Edge and Safari work without it. Your speech is sent to Groq to be turned into text.", fields: [f("GROQ_API_KEY")] },
    { id: "fish", title: "Assistant voice (Fish Audio)", note: "Optional. Without it the browser voice is used.", fields: [f("FISH_AUDIO_API_KEY"), f("FISH_AUDIO_VOICE_ID", false)] },
    { id: "telegram", title: "Telegram alerts", note: "Create a bot with @BotFather, paste its token, send your bot any message, then press Test. The chat ID fills itself in.", fields: [f("TELEGRAM_BOT_TOKEN"), f("TELEGRAM_CHAT_ID", false)] },
    { id: "whatsapp", title: "WhatsApp alerts (Twilio)", note: "Twilio sends the WhatsApp messages. In testing, join the Twilio sandbox from your phone first.", fields: [f("TWILIO_ACCOUNT_SID", false), f("TWILIO_AUTH_TOKEN"), f("TWILIO_WHATSAPP_FROM", false), f("WHATSAPP_TO", false)] },
    { id: "stripe", title: "Stripe payments", note: "Card payment links on invoices; payments are recorded automatically. Use an sk_test key first to try it safely.", fields: [f("STRIPE_SECRET_KEY")] },
    { id: "leads", title: "Website leads (Supabase)", note: "Reads enquiries from your website form's leads table so the inbox agent can answer them.", fields: [f("SUPABASE_URL", false), f("SUPABASE_SERVICE_KEY")] },
    { id: "clientapp", title: "Client app", note: "Joins Pearl OS to the client app through its signed door. Pearl OS always calls the app; the app never calls Pearl OS. Used for agreements clients sign in the app. Create the secret yourself and type the same value in both places.", fields: [f("PEARL_DOOR_URL", false), f("PEARL_DOOR_SECRET")] },
    { id: "web", title: "Web search", note: "Lets the assistant search the web and read pages. Any one key works: Brave first, then Tavily, then Firecrawl.", fields: [f("BRAVE_API_KEY"), f("TAVILY_API_KEY")] },
    { id: "firecrawl", title: "Firecrawl", note: "Reads websites that block simple readers or need JavaScript, lists every page on a site, and can search the web. Used when a normal read fails or comes back thin, so credits are only spent when needed.", fields: [f("FIRECRAWL_API_KEY"), f("FIRECRAWL_URL", false)] },
    { id: "privacy", title: "Breach checking", note: "All optional. The free sources already tell you which breaches you are in. A LeakCheck key is the only way to see the actual leaked values rather than just the kinds, and a Have I Been Pwned key lifts the hourly limit and adds the most trustworthy descriptions. Nothing here is needed to use the Privacy page.", fields: [f("LEAKCHECK_API_KEY"), f("HIBP_API_KEY")] },
    { id: "twentyi", title: "20i hosting", note: "Reads your hosting packages and domains for the Hosting page and renewal alerts. Read only.", fields: [f("TWENTYI_API_KEY")] },
    { id: "google", title: "Gmail and Google Calendar", note: `Optional. Lets people connect Gmail with a Continue with Google button, and powers the Calendar page. In Google Cloud switch on the Gmail API and the Google Calendar API, then create an OAuth client of type Web application with this redirect address: ${appUrl}/api/google/callback. Google only accepts an https address there, so the server needs its https name first. Set the app to In production, or Google ends each sign in after seven days.`, fields: [f("GOOGLE_CLIENT_ID", false), f("GOOGLE_CLIENT_SECRET")] },
  ];
  return (
    <>
      <PageHead eyebrow="Owner only" title="Settings" sub="Everything is set up here. No files to edit." />
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="h2">Connections</span><span className="faint">20i and other mailboxes are added by each person in Inbox</span></div>
        <Connections groups={groups} />
      </div>
      <form action={saveSettingsAction} className="stack">
        <div className="card">
          <div className="card-head"><span className="h2">Company</span></div>
          <div className="form-grid">
            <Field label="Company name"><input className="input" name="company_name" defaultValue={s.company.name} /></Field>
            <Field label="Company email"><input className="input" name="company_email" defaultValue={s.company.email} /></Field>
            <Field label="Company phone"><input className="input" name="company_phone" defaultValue={s.company.phone} /></Field>
            <Field label="VAT number"><input className="input" name="company_vat" defaultValue={s.company.vatNumber} /></Field>
            <Field label="Address" full><textarea className="textarea" name="company_address" defaultValue={s.company.address} /></Field>
            <input type="hidden" name="company_bank" value={s.company.bankDetails} />
            <Field label="Default currency">
              <select className="select" name="currency" defaultValue={s.currency}>{["GBP", "USD", "EUR", "ZAR", "ZWG"].map((c) => <option key={c}>{c}</option>)}</select>
            </Field>

            <Field label="Monthly income target"><input className="input" name="monthly_target" type="number" defaultValue={s.monthlyTarget} /></Field>
            <Field label="Team paid AI budget (USD). When any limit is reached, everyone except you uses free models until it resets. Leave empty for no limit" full>
              <div className="row wrap" style={{ gap: 10 }}>
                <label className="row" style={{ gap: 6 }}><span className="faint">Per day</span><input className="input" name="ai_budget_day" type="number" min="0" step="0.5" defaultValue={s.aiDailyBudget || ""} style={{ width: 110 }} /></label>
                <label className="row" style={{ gap: 6 }}><span className="faint">Per week</span><input className="input" name="ai_budget_week" type="number" min="0" step="0.5" defaultValue={s.aiWeeklyBudget || ""} style={{ width: 110 }} /></label>
                <label className="row" style={{ gap: 6 }}><span className="faint">Per month</span><input className="input" name="ai_budget" type="number" min="0" step="0.5" defaultValue={s.aiMonthlyBudget || ""} style={{ width: 110 }} /></label>
              </div>
            </Field>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">Invoices</span><span className="faint" style={{ fontSize: 12.5 }}>What is printed on every invoice. The layout itself is fixed.</span></div>
          <div className="form-grid">
            <Field label="Logo at the top left (PNG, JPG or WebP, under 600 KB). The company name is printed when there is none" full>
              <div className="row wrap" style={{ gap: 14 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {s.company.logo && <img src={s.company.logo} alt="Current logo" style={{ height: 44, background: "#fff", borderRadius: 6, padding: 4 }} />}
                <input type="file" name="company_logo" accept="image/png,image/jpeg,image/webp" />
                {s.company.logo && <label className="check"><input type="checkbox" name="company_logo_remove" /> Remove the logo</label>}
              </div>
            </Field>
            <Field label="Invoice number prefix (numbers read INV-2026-001)"><input className="input" name="invoice_prefix" defaultValue={s.invoicePrefix} /></Field>
            <Field label="Next invoice number this year, to carry on a sequence started elsewhere"><input className="input" name="invoice_start" type="number" min={1} defaultValue={s.invoiceStartAt ?? 1} /></Field>
            <Field label="Company registration number"><input className="input" name="company_number" defaultValue={s.company.number} /></Field>
            <Field label="Registered in"><input className="input" name="company_registered_in" defaultValue={s.company.registeredIn} placeholder="England and Wales" /></Field>
            <Field label="Website shown at the foot"><input className="input" name="company_website" defaultValue={s.company.website} placeholder="example.co.uk" /></Field>
            <Field label="Bank account name (leave empty to use the company name)"><input className="input" name="bank_payee" defaultValue={s.company.bank.payee} autoComplete="off" /></Field>
            <Field label="Bank"><input className="input" name="bank_name" defaultValue={s.company.bank.name} autoComplete="off" /></Field>
            <Field label="Sort code"><input className="input" name="bank_sort" defaultValue={s.company.bank.sortCode} autoComplete="off" /></Field>
            <Field label="Account number"><input className="input" name="bank_account" defaultValue={s.company.bank.account} autoComplete="off" /></Field>
            <Field label="Who to ask about an invoice"><input className="input" name="accounts_name" defaultValue={s.company.accounts.name} placeholder="Accounts Team" /></Field>
            <Field label="Accounts email"><input className="input" name="accounts_email" defaultValue={s.company.accounts.email} /></Field>
            <Field label="Accounts phone, with hours if you like"><input className="input" name="accounts_phone" defaultValue={s.company.accounts.phone} placeholder="+44 20 0000 0000, business hours" /></Field>
            <Field label="Client area address"><input className="input" name="accounts_area" defaultValue={s.company.accounts.clientArea} /></Field>
            <Field label="Statement printed in bold under the notes of each new invoice. It can be changed or removed on any one invoice" full><textarea className="textarea" name="invoice_terms" defaultValue={s.company.invoiceTerms} /></Field>
            <Field label="Bank of England base rate for each half year, one per line, such as 2027-01-01 4. Used for statutory late payment interest. The rate in force on 31 December covers January to June, and the rate on 30 June covers July to December" full><textarea className="textarea" name="base_rates" defaultValue={baseRatesText(s.latePayment?.rates ?? DEFAULT_BASE_RATES)} style={{ fontFamily: "ui-monospace, monospace", minHeight: 96 }} /></Field>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">AI</span></div>
          <div className="form-grid">
            <Field label="Default provider">
              <select className="select" name="ai_default" defaultValue={s.ai.defaultProvider}>
                <option value="anthropic">Claude API</option><option value="openrouter">OpenRouter</option><option value="gemini">Gemini API</option><option value="ollama">Local (Ollama)</option>
              </select>
            </Field>
            <div />
            <Field label="Claude model"><input className="input" name="model_anthropic" defaultValue={s.ai.models.anthropic} /></Field>
            <Field label="OpenRouter model (for example deepseek/deepseek-chat)"><input className="input" name="model_openrouter" defaultValue={s.ai.models.openrouter} /></Field>
            <Field label="Gemini model (for example gemini-3.8-flash; Test on the Gemini card lists what your key can use)"><input className="input" name="model_gemini" defaultValue={s.ai.models.gemini} /></Field>
            <Field label={`Local model${local.length ? ` (installed: ${local.join(", ")})` : " (none installed yet)"}`}><input className="input" name="model_ollama" defaultValue={s.ai.models.ollama} /></Field>
            <div />
            <div className="full row wrap">
              <label className="check"><input type="checkbox" name="enable_anthropic" defaultChecked={s.ai.enabled.anthropic} /> Enable Claude API</label>
              <label className="check"><input type="checkbox" name="enable_openrouter" defaultChecked={s.ai.enabled.openrouter} /> Enable OpenRouter</label>
              <label className="check"><input type="checkbox" name="enable_gemini" defaultChecked={s.ai.enabled.gemini} /> Enable Gemini API</label>
              <label className="check"><input type="checkbox" name="enable_ollama" defaultChecked={s.ai.enabled.ollama} /> Enable local models</label>
              <label className="check"><input type="checkbox" name="personal_local" defaultChecked={s.ai.personalLocalOnly} /> Personal chats always use the local model</label>
            </div>
            <Field label="More Claude models people can pick (one per line)"><textarea className="textarea" name="extra_anthropic" defaultValue={s.ai.extraModels.anthropic.join("\n")} /></Field>
            <Field label="More OpenRouter models (one per line, models ending in :free cost nothing)"><textarea className="textarea" name="extra_openrouter" defaultValue={s.ai.extraModels.openrouter.join("\n")} placeholder="for example a model id ending in :free" /></Field>
            <Field label="More Gemini models people can pick (one per line)"><textarea className="textarea" name="extra_gemini" defaultValue={s.ai.extraModels.gemini.join("\n")} /></Field>
            <Field label="More local models (installed ones are listed automatically)"><textarea className="textarea" name="extra_ollama" defaultValue={s.ai.extraModels.ollama.join("\n")} /></Field>
            <div />
            <Field label="Assistant instructions" full><textarea className="textarea" name="system_prompt" defaultValue={s.ai.systemPrompt} style={{ minHeight: 120 }} /></Field>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">Inbox agent</span><span className="faint">Which mailboxes it watches is set per mailbox in Inbox, Add or manage</span></div>
          <div className="form-grid">
            <Field label="How replies should be written" full><textarea className="textarea" name="agent_instructions" defaultValue={s.agent.instructions} style={{ minHeight: 120 }} /></Field>
            <Field label="Model the agent uses">
              <select className="select" name="agent_model" defaultValue={s.agent.provider ? `${s.agent.provider}::${s.agent.model}` : ""}>
                <option value="">Same as the default model</option>
                {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </Field>
            <Field label="Send website lead replies and invoices from">
              <select className="select" name="agent_send_from" defaultValue={s.agent.defaultSendAccountId}>
                <option value="">Automatic: the first business mailbox</option>
                {boxes.map((b) => <option key={b.id} value={b.id}>{b.email}</option>)}
              </select>
            </Field>
            <Field label="Alert me about new enquiries">
              <select className="select" name="agent_alert_on" defaultValue={s.agent.alertOn}>
                <option value="all">Every real enquiry</option><option value="high">Only urgent ones</option><option value="none">Never</option>
              </select>
            </Field>
          </div>
          <p className="faint" style={{ marginBottom: 0 }}>Prices and standard answers the agent may quote come from Memory notes tagged pricing, help or faq.</p>
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">Alerts</span><span className="faint">Connect each channel above, then choose which to use</span></div>
          <div className="row wrap" style={{ marginBottom: 12 }}>
            <label className="check"><input type="checkbox" name="alert_telegram" defaultChecked={s.alerts.telegram} /> Telegram</label>
            <label className="check"><input type="checkbox" name="alert_whatsapp" defaultChecked={s.alerts.whatsapp} /> WhatsApp</label>
            <label className="check"><input type="checkbox" name="alert_email" defaultChecked={s.alerts.email} /> Email</label>
          </div>
          <div className="form-grid">
            <Field label="Send email alerts to"><input className="input" name="alert_email_to" type="email" defaultValue={s.alerts.emailTo} /></Field>
            <Field label="Send email alerts from">
              <select className="select" name="alert_email_from" defaultValue={s.alerts.emailFromAccountId}>
                <option value="">Automatic: the first business mailbox</option>
                {boxes.map((b) => <option key={b.id} value={b.id}>{b.email}</option>)}
              </select>
            </Field>
          </div>
          <p className="faint" style={{ fontSize: 12.5 }}>Alerts, password links and welcome emails show {APP_NAME} as the sender, whichever mailbox carries them. To give them an address of their own, connect a mailbox kept for this in Inbox, Mail accounts, then choose it here.</p>
          {boxes.length === 0 && <p className="faint" style={{ fontSize: 12.5 }}>No mailbox is connected yet, so email alerts cannot be sent. Add one in Inbox, Mail accounts. After that alerts go out by themselves.</p>}
          <div className="row" style={{ marginTop: 12 }}><TestAlert /></div>
        </div>
        <div><button className="btn primary">Save settings</button></div>
      </form>
      <div className="card" style={{ marginTop: 16 }}><div className="card-head"><span className="h2">My password</span></div><OwnPasswordForm /></div>
      <div className="card" style={{ marginTop: 16 }}><div className="card-head"><span className="h2">Two step sign in</span><span className="faint">a code from your phone as well as your password</span></div><TwoStep enabled={user.totpEnabled} backupLeft={user.totpBackup.length} /></div>
      {user.role === "OWNER" && (
        <div className="card" style={{ marginTop: 16 }}><div className="card-head"><span className="h2">Backups</span></div>
          <BackupCard copyTo={s.backup?.copyTo ?? ""} items={backups} folder={backupDir()} last={backupRun?.lastRunAt ? `${dateTime(backupRun.lastRunAt)}. ${backupRun.lastResult ?? ""}` : ""} lastOk={backupRun?.lastStatus !== "error"} />
        </div>
      )}
    </>
  );
}
