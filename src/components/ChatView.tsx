"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Mic, MicOff, Volume2, VolumeX, Send, Lock, Cloud, Cpu, Square, Crown, User, AudioLines, PhoneOff } from "lucide-react";

type Msg = { id: string; role: string; content: string; createdAt?: string | Date | null; authorId?: string | null; authorName?: string | null; authorRole?: string | null; provider?: string | null; model?: string | null; costUsd?: number | null; tokensIn?: number | null; tokensOut?: number | null };
type ProviderOpt = { id: string; provider: string; model: string; label: string; free: boolean };

/* minimal markdown: code blocks, bold, line breaks, bullets */
function render(text: string) {
  const parts = text.split(/```(?:\w+)?\n?([\s\S]*?)```/g);
  return parts.map((p, i) =>
    i % 2 ? <pre key={i}><code>{p}</code></pre> : (
      <div key={i} dangerouslySetInnerHTML={{ __html: p
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/^\s*[-*] (.+)$/gm, "&bull; $1")
        .replace(/\n/g, "<br/>") }} />
    ),
  );
}

type SREvent = { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
type SR = { start(): void; stop(): void; abort(): void; onresult: ((e: SREvent) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null; continuous: boolean; interimResults: boolean; lang: string };

const MIC_HELP: Record<string, string> = {
  "not-allowed": "The microphone is blocked for this page. Click the icon at the left of the address bar, set Microphone to Allow, then reload.",
  "service-not-allowed": "This browser does not allow voice typing here. Open Pearl OS in Google Chrome or Safari.",
  "audio-capture": "No microphone was found. Plug one in or check your sound input settings.",
  network: "The browser could not reach its speech service. Voice typing works in Google Chrome, Edge and Safari; it does not work in Brave, Arc, Firefox or the Claude app's built in browser. Check you are online too.",
  "language-not-supported": "This browser does not support English voice typing.",
};

export function ChatView({ conversationId, initial, scope, providers, defaultProvider, forcedLocal, readOnly, userName, me, multi, autoTalk }: {
  conversationId: string; initial: Msg[]; scope: "PERSONAL" | "BUSINESS"; providers: ProviderOpt[]; defaultProvider: string; forcedLocal: boolean; readOnly?: boolean; userName: string;
  me: { id: string; name: string; role: string }; multi: boolean; // multi: more than one person can write here, so show names
  autoTalk?: boolean; // opened from the Talk button: start the voice chat straight away
}) {
  const [msgs, setMsgs] = useState<Msg[]>(initial);
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // start where the chat left off: the model that wrote the last reply, if it is still available
  const lastUsed = [...initial].reverse().find((m) => m.role === "assistant" && m.provider);
  const startId = lastUsed && providers.some((p) => p.id === `${lastUsed.provider}::${lastUsed.model}`) ? `${lastUsed.provider}::${lastUsed.model}`
    : providers.find((p) => p.provider === (forcedLocal ? "ollama" : defaultProvider))?.id ?? providers[0]?.id ?? "";
  const [choice, setChoice] = useState(startId);
  const current = providers.find((p) => p.id === choice);
  const provider = current?.provider ?? "ollama";
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [live, setLive] = useState(false); // hands free: listen, answer out loud, listen again
  const [heard, setHeard] = useState(""); // words as they are recognised
  const liveRef = useRef(false), busyRef = useRef(false), quietRef = useRef(0), voicedRef = useRef(false);
  const recRef = useRef<SR | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => { const el = listRef.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);
  useEffect(() => { try { setSpeak(localStorage.getItem("pearl_speak") === "1"); } catch {} }, []);

  // business chats update live: check for messages from colleagues every few seconds while the tab is open
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;
  useEffect(() => {
    if (scope !== "BUSINESS") return;
    let stop = false;
    const tick = async () => {
      if (stop || document.hidden) return;
      const real = msgsRef.current.filter((m) => !m.id.startsWith("tmp") && m.createdAt);
      const after = real.length ? new Date(real[real.length - 1].createdAt as string).toISOString() : new Date(0).toISOString();
      try {
        const r = await fetch(`/api/chat/messages?c=${conversationId}&after=${encodeURIComponent(after)}`, { cache: "no-store" });
        if (!r.ok) return;
        const { messages } = (await r.json()) as { messages: Msg[] };
        if (!messages.length || stop) return;
        setMsgs((cur) => {
          const have = new Set(cur.map((m) => m.id));
          const fresh = messages.filter((m) => !have.has(m.id));
          if (!fresh.length) return cur;
          // replace my own not yet confirmed message with the saved copy
          const kept = cur.filter((m) => !(m.id.startsWith("tmp") && fresh.some((f) => f.role === "user" && f.authorId === m.authorId && f.content === m.content)));
          return [...kept, ...fresh];
        });
      } catch { /* offline for a moment; try again next tick */ }
    };
    const timer = setInterval(tick, 3000);
    return () => { stop = true; clearInterval(timer); };
  }, [scope, conversationId]);

  // someone else asked and the assistant is still working on it
  const last = msgs[msgs.length - 1];
  const othersWaiting = !busy && last?.role === "user" && last.authorId && last.authorId !== me.id && last.createdAt && Date.now() - new Date(last.createdAt).getTime() < 4 * 60_000;

  /** Reads a reply out loud. Uses Fish Audio when connected, otherwise the browser's own voice. Calls done when finished. */
  async function say(content: string, force = false, done?: () => void) {
    if (!speak && !force) { done?.(); return; }
    const plain = content.replace(/```[\s\S]*?```/g, " code block. ").replace(/https?:\/\/\S+/g, " link ").replace(/[*#`_>|]/g, "").replace(/\s+/g, " ").trim().slice(0, 1500);
    if (!plain) { done?.(); return; }
    const finish = () => { setSpeaking(false); done?.(); };
    setSpeaking(true);
    try {
      const r = await fetch("/api/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: plain }) });
      if (r.status === 200) {
        const url = URL.createObjectURL(await r.blob());
        const a = new Audio(url); audioRef.current = a;
        a.onended = () => { URL.revokeObjectURL(url); finish(); };
        a.onerror = finish;
        await a.play();
        return;
      }
    } catch { /* fall back to the browser voice */ }
    if (!("speechSynthesis" in window)) { finish(); setError("This browser cannot read replies out loud."); return; }
    // Chrome cuts long speech off after about 15 seconds, so speak one sentence at a time
    const parts = plain.match(/[^.!?]+[.!?]*\s*/g)?.reduce<string[]>((acc, p) => { if (acc.length && (acc[acc.length - 1] + p).length < 180) acc[acc.length - 1] += p; else acc.push(p); return acc; }, []) ?? [plain];
    const voices = speechSynthesis.getVoices();
    const voice = voices.find((v) => v.lang === "en-GB" && /Google|Daniel|Serena|Kate/i.test(v.name)) ?? voices.find((v) => v.lang === "en-GB") ?? voices.find((v) => v.lang.startsWith("en"));
    speechSynthesis.cancel();
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? "en-GB";
      if (i === parts.length - 1) { u.onend = finish; u.onerror = finish; }
      speechSynthesis.speak(u);
    });
  }

  function stopSpeaking() {
    audioRef.current?.pause(); if ("speechSynthesis" in window) speechSynthesis.cancel(); setSpeaking(false);
  }

  async function send(content?: string, byVoice = false) {
    const body = (content ?? text).trim();
    if (!body || busyRef.current) return;
    voicedRef.current = byVoice;
    busyRef.current = true;
    setText(""); setError(""); setBusy(true);
    setMsgs((m) => [...m, { id: "tmp" + Date.now(), role: "user", content: body, authorId: me.id, authorName: me.name, authorRole: me.role }]);
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId, text: body, provider: current?.provider, model: current?.model }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Request failed");
      setMsgs((m) => (m.some((x) => x.id === j.message.id) ? m : [...m, j.message]));
      if (j.message.notice) setError(j.message.notice);
      // a question asked by voice is answered by voice; in hands free mode the microphone opens again afterwards
      const again = () => { if (liveRef.current) listenRef.current(); };
      if (j.message.content.startsWith("No answer: ")) { if (voicedRef.current) say("Sorry, I could not get an answer. " + j.message.content.slice(11), true, again); }
      else say(j.message.content, voicedRef.current, again);
      router.refresh(); // updates the chat title in the list on the left
    } catch (e) {
      setError((e as Error).message);
      if (liveRef.current) endLive();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** Opens the microphone for one question. In hands free mode it is called again after every answer. */
  function listen() {
    const W = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
    const Ctor = W.SpeechRecognition || W.webkitSpeechRecognition;
    if (!Ctor) { setError("Voice typing is not available in this browser. Open Pearl OS in Google Chrome, Edge or Safari."); endLive(); return; }
    if (!window.isSecureContext) { setError("The microphone only works on https or on localhost. Open Pearl OS through its https address."); endLive(); return; }
    recRef.current?.abort();
    stopSpeaking();
    const rec = new Ctor();
    let finalText = "", failed = "";
    rec.lang = "en-GB"; rec.continuous = false; rec.interimResults = true;
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) { if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript; }
      setHeard((finalText + " " + interim).trim());
    };
    rec.onerror = (e) => { failed = e.error; };
    rec.onend = () => {
      setListening(false); setHeard("");
      if (recRef.current !== rec) return; // replaced by a newer one
      const said = finalText.trim();
      if (said) { quietRef.current = 0; sendRef.current(said, true); return; }
      if (failed && failed !== "no-speech" && failed !== "aborted") { setError(MIC_HELP[failed] ?? `Voice typing stopped: ${failed}`); endLive(); return; }
      // nothing said: in hands free mode keep waiting for a while, then stop so the microphone is not left open
      if (liveRef.current && failed !== "aborted") { if (++quietRef.current < 4) listenRef.current(); else endLive(); }
    };
    recRef.current = rec;
    try { rec.start(); setListening(true); setError(""); } catch { setError("The microphone could not start. Reload the page and try again."); endLive(); }
  }

  function toggleMic() {
    if (listening) { recRef.current?.stop(); return; }
    listen();
  }

  // hands free mode runs across many renders; always call the newest versions so a model switch mid conversation is respected
  const sendRef = useRef(send), listenRef = useRef(listen);
  sendRef.current = send; listenRef.current = listen;

  function startLive() { liveRef.current = true; quietRef.current = 0; setLive(true); listen(); }
  function endLive() { liveRef.current = false; setLive(false); const r = recRef.current; recRef.current = null; r?.abort(); setListening(false); setHeard(""); }
  useEffect(() => {
    if (!autoTalk) return;
    router.replace(`/chat/${conversationId}`); // so a reload does not open the microphone again
    const t = setTimeout(() => startLive(), 300);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // stop the microphone and any speech when leaving the chat
  useEffect(() => () => { liveRef.current = false; recRef.current?.abort(); if ("speechSynthesis" in window) speechSynthesis.cancel(); audioRef.current?.pause(); }, []);

  const state = busy ? "thinking" : speaking ? "speaking" : listening ? "listening" : "idle";
  const isLocal = provider === "ollama";

  return (
    <div className="chat-main">
      {!readOnly && (
        <div className="live-banner">
          <div className={`orb ${state}`} />
          <div style={{ flex: 1 }}>
            <div className="eyebrow">{live && <span className="live-dot" />}{busy ? "Thinking" : speaking ? "Speaking" : listening ? "Listening" : live ? "Hands free" : "Ready"}</div>
            <div style={{ fontSize: 18, fontWeight: 300, margin: "4px 0 10px" }}>{busy ? "Working on it." : listening ? (heard || "Listening. Just talk.") : speaking ? "Answering out loud." : `How can I help, ${userName.split(" ")[0]}?`}</div>
            <div className="row wrap" style={{ gap: 6 }}>
              {live
                ? <button className="btn sm danger" onClick={() => { endLive(); stopSpeaking(); }}><PhoneOff /> End voice chat</button>
                : <button className="btn sm primary" onClick={startLive} disabled={busy} title="Talk back and forth without touching the keyboard"><AudioLines /> Start voice chat</button>}
              {!live && <button className="btn sm" onClick={toggleMic} title="Speak one question">{listening ? <MicOff /> : <Mic />} {listening ? "Stop" : "Mic"}</button>}
              {!live && <button className="btn sm" title="Read typed replies out loud too" onClick={() => { const v = !speak; setSpeak(v); try { localStorage.setItem("pearl_speak", v ? "1" : "0"); } catch {} if (!v) stopSpeaking(); }}>{speak ? <Volume2 /> : <VolumeX />} Sound {speak ? "on" : "off"}</button>}
              {speaking && <button className="btn sm" onClick={() => { stopSpeaking(); if (liveRef.current) listen(); }}><Square /> {live ? "Skip" : "Stop voice"}</button>}
            </div>
          </div>
          <div className="stack" style={{ gap: 6, minWidth: 190 }}>
            <span className="stat-label">Model</span>
            <select className="select" value={choice} onChange={(e) => setChoice(e.target.value)}>
              {providers.filter((p) => !forcedLocal || p.provider === "ollama").map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            <span className="faint" style={{ fontSize: 11 }}>{forcedLocal ? "Personal chat: local models only" : "Switch any time, the chat carries over"}</span>
          </div>
        </div>
      )}

      <div className="messages" ref={listRef}>
        {msgs.length === 0 && !readOnly && (
          <div className="hello">
            <div>
              <h2 className="h1">Ask anything.</h2>
              <p className="sub">Your clients, projects, tasks{scope === "BUSINESS" ? " and money" : ""} are connected.</p>
              <div className="chips">
                {["Plan my day", "Which invoices are overdue?", "What tasks are open this week?", "Summarise my active projects"].map((q) => (
                  <button key={q} className="btn sm" onClick={() => send(q)}>{q}</button>
                ))}
              </div>
            </div>
          </div>
        )}
        {msgs.map((m) => (
          <div key={m.id} className={`msg ${m.role}${m.role === "assistant" && m.content.startsWith("No answer: ") ? " failed" : ""}${m.role === "user" && m.authorRole === "OWNER" && multi ? " by-owner" : ""}${m.role === "user" && multi && m.authorId !== me.id ? " by-other" : ""}`}>
            {m.role === "user" && multi && (
              <div className="meta author">
                {m.authorRole === "OWNER" ? <Crown size={12} /> : <User size={12} />}
                {m.authorId === me.id ? "You" : m.authorName ?? "Former member"}
                {m.authorRole === "OWNER" && <span className="pill owner-pill">Owner</span>}
              </div>
            )}
            {m.role === "assistant" && (
              <div className="meta">
                {m.provider === "ollama" ? <Cpu size={12} /> : <Cloud size={12} />} {m.model}
                <span className={`pill ${m.provider === "ollama" || m.model?.endsWith(":free") ? "green" : "violet"}`} style={{ padding: "0 7px", fontSize: 10 }}>{m.provider === "ollama" || m.model?.endsWith(":free") ? "free" : "paid"}</span>
                {m.tokensIn != null && <span>· {((m.tokensIn ?? 0) + (m.tokensOut ?? 0)).toLocaleString()} tokens</span>}
                {m.costUsd != null && m.costUsd > 0 && <span>· ${m.costUsd.toFixed(4)}</span>}
              </div>
            )}
            {render(m.content)}
          </div>
        ))}
        {busy && <div className="msg assistant muted">Thinking...</div>}
        {othersWaiting && <div className="msg assistant muted">Answering {last.authorRole === "OWNER" ? `${last.authorName} (owner)` : last.authorName ?? "a colleague"}...</div>}
        {error && <div className="flash">{error}</div>}
      </div>

      {!readOnly && (
        <>
          <div className="privacy">{isLocal ? <><Lock /> Local: stays on your server</> : <><Cloud /> Sent to {current?.label}</>}{scope === "PERSONAL" && " · Personal chat"}</div>
          <div className="composer">
            <textarea value={text} placeholder="Ask anything..." onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
            <div className="row between">
              <button className="icon-btn" onClick={toggleMic} title="Voice input">{listening ? <MicOff /> : <Mic />}</button>
              <button className="btn primary sm" onClick={() => send()} disabled={busy || !text.trim()}><Send /> Send</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
