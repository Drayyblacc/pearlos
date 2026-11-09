"use client";
import { useActionState, useRef, useState } from "react";
import { Upload, Copy, Check, Lock, Briefcase, MessageCircleQuestion, Loader2, RotateCcw } from "lucide-react";
import { reviewMemoryImport, saveMemoryImport, type ImportState } from "@/actions/memory";

const PROMPT = "List everything you remember about me, one fact per line, with no headings, no numbering and nothing else. Include my work, businesses, people, preferences and anything you have saved in memory.";
const SOURCES = ["ChatGPT", "Claude", "Gemini", "Copilot", "Other"];

export function MemoryImport({ owner }: { owner: boolean }) {
  const [review, reviewAction, reviewing] = useActionState<ImportState, FormData>(reviewMemoryImport, { stage: "start" });
  const [saved, saveAction, saving] = useActionState<ImportState, FormData>(saveMemoryImport, { stage: "start" });
  const [copied, setCopied] = useState(false);
  const [scope, setScope] = useState<"BUSINESS" | "PERSONAL">(owner ? "PERSONAL" : "BUSINESS");
  const text = useRef<HTMLTextAreaElement>(null);
  const done = saved.stage === "done" && saved.ok;
  const inReview = review.stage === "review" && !done;

  const loadFile = async (f?: File | null) => { if (f && text.current) text.current.value = (await f.text()).slice(0, 300_000); };

  if (done) {
    return (
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="h2">Import from another AI</span></div>
        <div className="flash ok">{saved.ok}</div>
        <button className="btn sm" onClick={() => location.reload()}><RotateCcw /> Import more</button>
      </div>
    );
  }

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head">
        <span className="h2">Import from another AI</span>
        <span className="faint">Nothing is saved until you check it and press Save</span>
      </div>

      {!inReview && (
        <form action={reviewAction} className="stack">
          <ol className="faint mi-steps">
            <li>In the other assistant, send this message and copy its reply:
              <div className="mi-prompt"><span>{PROMPT}</span>
                <button type="button" className="btn sm" onClick={() => { navigator.clipboard?.writeText(PROMPT); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}</button>
              </div>
            </li>
            <li>Paste the reply below, or choose a memory export file (.txt, .md or .json).</li>
            <li>Pearl OS tidies it, asks you what it needs to understand, and you choose what to keep.</li>
          </ol>
          <div className="row wrap" style={{ gap: 10 }}>
            <label className="stack" style={{ gap: 4 }}><span className="stat-label">From</span>
              <select className="select" name="from" defaultValue={review.from ?? "ChatGPT"}>{SOURCES.map((s) => <option key={s}>{s}</option>)}</select>
            </label>
            <div className="stack" style={{ gap: 4 }}><span className="stat-label">This memory is</span>
              <div className="seg">
                {owner && <button type="button" className={scope === "PERSONAL" ? "on" : ""} onClick={() => setScope("PERSONAL")}><Lock size={12} /> Personal</button>}
                <button type="button" className={scope === "BUSINESS" ? "on" : ""} onClick={() => setScope("BUSINESS")}><Briefcase size={12} /> Business</button>
              </div>
            </div>
            <input type="hidden" name="scope" value={scope} />
            <label className="btn sm" style={{ alignSelf: "flex-end" }}><Upload /> Choose file
              <input type="file" accept=".txt,.md,.json,text/plain,application/json" hidden onChange={(e) => loadFile(e.target.files?.[0])} />
            </label>
          </div>
          <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
            {scope === "PERSONAL" ? "Personal: only you can see these notes, and they are never shown to your team." : "Business: your team and the inbox agent can use these notes."} You can still change single facts in the next step.
          </p>
          <textarea ref={text} className="textarea" name="text" rows={8} placeholder="Paste what the other assistant remembers about you" defaultValue="" />
          {review.error && <div className="flash err">{review.error}</div>}
          <div><button className="btn primary" disabled={reviewing}>{reviewing ? <Loader2 className="spin" /> : <MessageCircleQuestion />} {reviewing ? "Reading it, this can take a minute" : "Review with the assistant"}</button></div>
        </form>
      )}

      {inReview && (
        <form action={saveAction} className="stack">
          <input type="hidden" name="from" value={review.from} />
          <input type="hidden" name="scope" value={review.scope} />
          <input type="hidden" name="count" value={review.facts?.length ?? 0} />
          {review.aiError && <div className="flash">{review.aiError}</div>}

          {!!review.questions?.length && (
            <div className="mi-questions">
              <div className="eyebrow"><MessageCircleQuestion size={12} /> Questions from the assistant</div>
              <p className="faint" style={{ margin: "2px 0 10px", fontSize: 12.5 }}>Answer what you can. Your answers are saved as memory too. Leave any blank to skip it.</p>
              {review.questions.map((q, i) => (
                <label key={i} className="stack" style={{ gap: 4, marginBottom: 10 }}>
                  <input type="hidden" name={`q_${i}`} value={q.q} />
                  <span>{q.q}</span>
                  {q.why && <span className="faint" style={{ fontSize: 12 }}>{q.why}</span>}
                  <input className="input" name={`a_${i}`} placeholder="Your answer" />
                </label>
              ))}
            </div>
          )}

          <div className="row between">
            <span className="stat-label">{review.facts?.filter((f) => f.keep).length} of {review.facts?.length} facts ticked{review.model ? ` · reviewed by ${review.model}` : ""}</span>
          </div>
          <div className="mi-facts">
            {review.facts?.map((f, i) => (
              <div key={i} className={`mi-fact ${f.keep ? "" : "dropped"}`}>
                <input type="checkbox" name={`keep_${i}`} defaultChecked={f.keep} aria-label="Keep this fact" />
                <div className="stack" style={{ gap: 3, flex: 1 }}>
                  <input className="input mi-text" name={`text_${i}`} defaultValue={f.text} />
                  {f.note && <span className="faint" style={{ fontSize: 12 }}>{f.note}</span>}
                </div>
                {owner ? (
                  <select className="select mi-scope" name={`scope_${i}`} defaultValue={f.scope}><option value="PERSONAL">Personal</option><option value="BUSINESS">Business</option></select>
                ) : <input type="hidden" name={`scope_${i}`} value="BUSINESS" />}
              </div>
            ))}
          </div>
          {saved.error && <div className="flash err">{saved.error}</div>}
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary" disabled={saving}>{saving ? <Loader2 className="spin" /> : <Check />} {saving ? "Saving" : "Save to memory"}</button>
            <button type="button" className="btn" onClick={() => location.reload()}>Start again</button>
          </div>
        </form>
      )}
    </div>
  );
}
