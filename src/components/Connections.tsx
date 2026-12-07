"use client";
import { useActionState, useState } from "react";
import { PlugZap, Save } from "lucide-react";
import { saveConnections, testConnection, testAlerts, type ConnState } from "@/actions/settings";

type Field = { name: string; label: string; hint: string; secret: boolean; status: { set: boolean; source: string | null; preview: string } };
type Group = { id: string; title: string; note: string; fields: Field[] };

function TestButton({ which }: { which: string }) {
  const [state, action, pending] = useActionState<ConnState, FormData>(testConnection, undefined);
  const [unsaved, setUnsaved] = useState(false);
  // Test reads what is saved, not what is typed. Something typed in this card and not saved yet is caught here, so a new key is never "tested" as the old one
  const check = (e: React.MouseEvent<HTMLButtonElement>) => {
    const typed = [...(e.currentTarget.closest(".card")?.querySelectorAll<HTMLInputElement>("input.input") ?? [])].some((i) => i.value.trim() !== "");
    setUnsaved(typed);
    if (typed) e.preventDefault();
  };
  return (
    <form action={action} className="row wrap" style={{ gap: 8 }}>
      <input type="hidden" name="which" value={which} />
      <button form="connections" className="btn sm primary"><Save /> Save</button>
      <button className="btn sm" disabled={pending} onClick={check}><PlugZap /> {pending ? "Testing..." : "Test"}</button>
      {unsaved ? <span style={{ color: "var(--amber)", fontSize: 12.5 }}>What you typed here is not saved yet. Press Save first, then Test.</span> : <>
        {state?.ok && <span style={{ color: "var(--green)", fontSize: 12.5 }}>{state.ok}</span>}
        {state?.error && <span style={{ color: "var(--amber)", fontSize: 12.5 }}>{state.error}</span>}
      </>}
    </form>
  );
}

export function Connections({ groups }: { groups: Group[] }) {
  const [state, action, pending] = useActionState<ConnState, FormData>(saveConnections, undefined);
  return (
    <div className="stack">
      {state?.ok && <div className="flash ok">{state.ok}</div>}
      {state?.error && <div className="flash">{state.error}</div>}
      <form action={action} id="connections" />
      <div className="grid g2">
        {groups.map((g) => {
          const connected = g.id === "web" || g.id === "firecrawl" ? g.fields.some((f) => f.status.set) : g.fields.filter((f) => f.secret).every((f) => f.status.set) && g.fields.some((f) => f.status.set);
          return (
            <div key={g.id} className="card flat">
              <div className="card-head">
                <span className="h2">{g.title}</span>
                <span className={`pill ${connected || g.id === "ollama" ? "green" : "amber"}`}><span className="dot" />{g.id === "ollama" ? "no key needed" : connected ? "saved, press Test" : "not set"}</span>
              </div>
              <p className="faint" style={{ marginTop: 0 }}>{g.note}</p>
              <div className="stack" style={{ gap: 10 }}>
                {g.fields.map((f) => (
                  <div key={f.name} className="field">
                    <label>{f.label} <span className="faint">· {f.hint}</span></label>
                    <input form="connections" className="input" name={f.name} type={f.secret ? "password" : "text"} autoComplete="off"
                      placeholder={f.status.set ? `Saved ${f.status.preview}${f.status.source === "server file" ? " (from server file)" : ""}. Paste to replace.` : "Paste here"} />
                    {f.status.set && f.status.source === "app" && <label className="check" style={{ fontSize: 12 }}><input form="connections" type="checkbox" name={`remove_${f.name}`} /> Remove</label>}
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 12 }}><TestButton which={g.id} /></div>
            </div>
          );
        })}
      </div>
      <div><button form="connections" className="btn primary" disabled={pending}><Save /> {pending ? "Saving..." : "Save connections"}</button></div>
      <p className="faint" style={{ margin: 0 }}>Every Save button here saves all the boxes in this section. The Save settings button further down the page does not save these. Keys are encrypted before they are stored and are never shown again in full. Changes are recorded in the activity log without the key itself.</p>
    </div>
  );
}

export function TestAlert() {
  const [state, action, pending] = useActionState<ConnState, FormData>(testAlerts, undefined);
  return (
    // sits inside the settings form, so it is a button with its own action and not a second form (a form inside a form is dropped by browsers)
    <div className="row wrap" style={{ gap: 8 }}>
      <button formAction={action} className="btn sm" disabled={pending}><PlugZap /> {pending ? "Sending..." : "Send a test alert to every channel that is on"}</button>
      {state?.ok && <span style={{ color: "var(--green)", fontSize: 12.5 }}>{state.ok}</span>}
      {state?.error && <span style={{ color: "var(--amber)", fontSize: 12.5 }}>{state.error}</span>}
    </div>
  );
}
