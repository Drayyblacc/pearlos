import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { saveSettingsAction } from "@/actions/settings";
import { ollamaModels } from "@/lib/ai/providers";
import { SECRET_FIELDS, secretStatus, type SecretName } from "@/lib/secrets";
import { Connections } from "@/components/Connections";
import { PageHead, Field } from "@/components/ui";
import { OwnPasswordForm } from "@/components/TeamForms";

export default async function SettingsPage() {
  await requireUser("settings");
  const s = await getSettings();
  const local = await ollamaModels();
  const status = await secretStatus();
  const appUrl = process.env.APP_URL ?? "";
  const f = (n: SecretName, secret = true) => ({ name: n, label: SECRET_FIELDS[n].label, hint: SECRET_FIELDS[n].hint, secret, status: status[n] });
  const groups = [
    { id: "anthropic", title: "Claude (paid)", note: "Best quality. Pay per use.", fields: [f("ANTHROPIC_API_KEY")] },
    { id: "openrouter", title: "OpenRouter (paid and free)", note: "One key for many models, including free ones whose names end in :free.", fields: [f("OPENROUTER_API_KEY")] },
    { id: "ollama", title: "Local AI (free)", note: `Runs on this computer through the Ollama app. ${local.length ? `Installed: ${local.join(", ")}.` : "No models installed yet: in Terminal run ollama pull qwen3:8b"}`, fields: [f("OLLAMA_URL", false)] },
    { id: "fish", title: "Assistant voice (Fish Audio)", note: "Optional. Without it the browser voice is used.", fields: [f("FISH_AUDIO_API_KEY"), f("FISH_AUDIO_VOICE_ID", false)] },
    { id: "google", title: "Gmail and Google Calendar", note: `Optional. In Google Cloud create an OAuth client of type Web application with redirect address ${appUrl}/api/google/callback`, fields: [f("GOOGLE_CLIENT_ID", false), f("GOOGLE_CLIENT_SECRET")] },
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
            <Field label="Bank details printed on invoices" full><textarea className="textarea" name="company_bank" defaultValue={s.company.bankDetails} /></Field>
            <Field label="Default currency">
              <select className="select" name="currency" defaultValue={s.currency}>{["GBP", "USD", "EUR", "ZAR", "ZWG"].map((c) => <option key={c}>{c}</option>)}</select>
            </Field>
            <Field label="Invoice number prefix"><input className="input" name="invoice_prefix" defaultValue={s.invoicePrefix} /></Field>
            <Field label="Monthly income target"><input className="input" name="monthly_target" type="number" defaultValue={s.monthlyTarget} /></Field>
            <Field label="Team AI budget per month (USD)"><input className="input" name="ai_budget" type="number" defaultValue={s.aiMonthlyBudget} /></Field>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">AI</span></div>
          <div className="form-grid">
            <Field label="Default provider">
              <select className="select" name="ai_default" defaultValue={s.ai.defaultProvider}>
                <option value="anthropic">Claude API</option><option value="openrouter">OpenRouter</option><option value="ollama">Local (Ollama)</option>
              </select>
            </Field>
            <div />
            <Field label="Claude model"><input className="input" name="model_anthropic" defaultValue={s.ai.models.anthropic} /></Field>
            <Field label="OpenRouter model (for example deepseek/deepseek-chat)"><input className="input" name="model_openrouter" defaultValue={s.ai.models.openrouter} /></Field>
            <Field label={`Local model${local.length ? ` (installed: ${local.join(", ")})` : " (none installed yet)"}`}><input className="input" name="model_ollama" defaultValue={s.ai.models.ollama} /></Field>
            <div />
            <div className="full row wrap">
              <label className="check"><input type="checkbox" name="enable_anthropic" defaultChecked={s.ai.enabled.anthropic} /> Enable Claude API</label>
              <label className="check"><input type="checkbox" name="enable_openrouter" defaultChecked={s.ai.enabled.openrouter} /> Enable OpenRouter</label>
              <label className="check"><input type="checkbox" name="enable_ollama" defaultChecked={s.ai.enabled.ollama} /> Enable local models</label>
              <label className="check"><input type="checkbox" name="personal_local" defaultChecked={s.ai.personalLocalOnly} /> Personal chats always use the local model</label>
            </div>
            <Field label="More Claude models people can pick (one per line)"><textarea className="textarea" name="extra_anthropic" defaultValue={s.ai.extraModels.anthropic.join("\n")} /></Field>
            <Field label="More OpenRouter models (one per line, models ending in :free cost nothing)"><textarea className="textarea" name="extra_openrouter" defaultValue={s.ai.extraModels.openrouter.join("\n")} placeholder="for example a model id ending in :free" /></Field>
            <Field label="More local models (installed ones are listed automatically)"><textarea className="textarea" name="extra_ollama" defaultValue={s.ai.extraModels.ollama.join("\n")} /></Field>
            <div />
            <Field label="Assistant instructions" full><textarea className="textarea" name="system_prompt" defaultValue={s.ai.systemPrompt} style={{ minHeight: 120 }} /></Field>
          </div>
        </div>
        <div><button className="btn primary">Save settings</button></div>
      </form>
      <div className="card" style={{ marginTop: 16 }}><div className="card-head"><span className="h2">My password</span></div><OwnPasswordForm /></div>
    </>
  );
}
