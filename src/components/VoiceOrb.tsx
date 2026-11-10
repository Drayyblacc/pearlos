"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AudioLines, PhoneOff, MessageSquare, Plus, Square } from "lucide-react";
import { hear, speak, stopSpeaking, type HearHandle } from "@/lib/voiceClient";

type State = "idle" | "listening" | "transcribing" | "thinking" | "speaking";
const KEY = "pearl_voice_chat";

/**
 * The voice assistant in the side menu. Works on any page: press Talk, speak, and it answers out loud and
 * listens again. Everything said is saved as a normal business chat that can be opened at any time.
 */
export function VoiceOrb({ firstName }: { firstName: string }) {
  const [state, setState] = useState<State>("idle");
  const [on, setOn] = useState(false);
  const [you, setYou] = useState("");
  const [reply, setReply] = useState("");
  const [error, setError] = useState("");
  const [chatId, setChatId] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const onRef = useRef(false), handle = useRef<HearHandle | null>(null), quiet = useRef(0), chat = useRef<string | null>(null);

  useEffect(() => { try { const id = sessionStorage.getItem(KEY); if (id) { chat.current = id; setChatId(id); } } catch {} }, []);
  useEffect(() => () => { onRef.current = false; handle.current?.cancel(); stopSpeaking(); }, []);

  function end(message = "") {
    onRef.current = false; setOn(false);
    const h = handle.current; handle.current = null; h?.cancel();
    stopSpeaking(); setState("idle"); setLevel(0);
    if (message) setError(message);
  }

  async function ask(text: string) {
    setState("thinking"); setYou(text); setReply("");
    try {
      if (!chat.current) {
        const r = await fetch("/api/chat/start", { method: "POST" });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "Could not start a chat");
        chat.current = j.id; setChatId(j.id);
        try { sessionStorage.setItem(KEY, j.id); } catch {}
      }
      const r = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: chat.current, text, voice: true }) });
      const j = await r.json();
      if (r.status === 404) { chat.current = null; setChatId(null); try { sessionStorage.removeItem(KEY); } catch {} throw new Error("That chat no longer exists. Press Talk to start a new one."); }
      if (!r.ok) throw new Error(j.error || "No answer");
      const content: string = j.message.content;
      const failed = content.startsWith("No answer: ");
      const said = failed ? `Sorry, I could not get an answer. ${content.slice(11)}` : content;
      setReply(said);
      if (!onRef.current) { setState("idle"); return; }
      setState("speaking");
      await speak(said);
      if (failed) return end();
      if (onRef.current) listen();
    } catch (e) {
      end((e as Error).message);
    }
  }

  function listen() {
    handle.current?.cancel();
    setState("listening"); setError("");
    const h = hear({ onPartial: setYou, onLevel: setLevel, onState: (s) => setState(s) });
    handle.current = h;
    h.done.then((said) => {
      if (handle.current !== h) return;
      setLevel(0);
      if (said) { quiet.current = 0; ask(said); return; }
      if (!onRef.current) return;
      if (++quiet.current < 3) listen(); else end(); // silence: stop so the microphone is not left open
    }).catch((e: Error) => { if (handle.current !== h) return; end(e.message === "cancelled" ? "" : e.message); });
  }

  function start() { onRef.current = true; quiet.current = 0; setOn(true); setYou(""); setReply(""); listen(); }
  function fresh() { end(); chat.current = null; setChatId(null); setYou(""); setReply(""); try { sessionStorage.removeItem(KEY); } catch {} }

  const label = state === "listening" ? "Listening" : state === "transcribing" ? "Working out what you said" : state === "thinking" ? "Thinking" : state === "speaking" ? "Speaking" : "Assistant ready";
  const orb = state === "thinking" || state === "transcribing" ? "thinking" : state === "speaking" ? "speaking" : state === "listening" ? "listening" : "idle";
  return (
    <div className={`orb-card ${on ? "on" : ""}`}>
      <div className={`orb ${orb}`} style={state === "listening" ? { transform: `scale(${1 + level * 0.18})` } : undefined} />
      <div style={{ fontSize: 12 }} aria-live="polite"><span className="live-dot" style={on ? undefined : { background: "var(--green)", animation: "none" }} />{label}</div>
      {(you || reply) && (
        <div className="orb-talk">
          {you && <div className="orb-you">{you}</div>}
          {reply && <div className="orb-reply">{reply.length > 260 ? `${reply.slice(0, 260)}...` : reply}</div>}
        </div>
      )}
      {error && <div className="orb-err">{error}</div>}
      <div className="row" style={{ gap: 6, justifyContent: "center", marginTop: 10, flexWrap: "wrap" }}>
        {on
          ? <button className="btn sm danger" onClick={() => end()}><PhoneOff /> End</button>
          : <button className="btn sm primary" onClick={start} title={`Talk to the assistant from any page, ${firstName}`}><AudioLines /> Talk</button>}
        {state === "speaking" && <button className="btn sm" onClick={() => { stopSpeaking(); }} title="Skip the rest of this answer"><Square /></button>}
        {state === "listening" && you && <button className="btn sm" onClick={() => handle.current?.stop()} title="I have finished speaking">Send</button>}
      </div>
      {chatId && (
        <div className="row" style={{ gap: 10, justifyContent: "center", marginTop: 8, fontSize: 11.5 }}>
          <Link href={`/chat/${chatId}`} className="muted" title="Read this conversation or carry on by typing"><MessageSquare size={11} /> Open chat</Link>
          {!on && <button type="button" className="linkish" onClick={fresh} title="Start a separate conversation next time"><Plus size={11} /> New</button>}
        </div>
      )}
    </div>
  );
}
