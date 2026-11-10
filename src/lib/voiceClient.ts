"use client";
/**
 * Hearing and speaking, shared by the chat page and the voice assistant in the side menu.
 *
 * Hearing has two engines:
 *  1. the browser's own voice typing (Chrome, Edge, Safari): instant, words appear as you speak;
 *  2. a recorder that sends what you said to the server to be turned into text (any browser, needs the Groq key).
 * Brave, Firefox and Arc have no working voice typing, so they use the recorder.
 */

type SREvent = { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
type SR = { start(): void; stop(): void; abort(): void; onresult: ((e: SREvent) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null; continuous: boolean; interimResults: boolean; lang: string };

export type HearOptions = { onPartial?: (text: string) => void; onLevel?: (level: number) => void; onState?: (s: "listening" | "transcribing") => void };
export type HearHandle = { /** finish now and use what was said so far */ stop(): void; /** throw it away */ cancel(): void; /** the words, or "" if nothing was said */ done: Promise<string> };

const MIC_HELP: Record<string, string> = {
  "not-allowed": "The microphone is blocked for this page. Click the icon at the left of the address bar, set Microphone to Allow, then reload.",
  "audio-capture": "No microphone was found. Plug one in or check your sound input settings.",
  "language-not-supported": "This browser does not support English voice typing.",
};
export const NEEDS_KEY = "This browser has no voice typing of its own (Brave, Firefox and Arc do not). Either open Pearl OS in Google Chrome or Safari, or ask the owner to add the free Groq key under Settings, Connections, Voice typing.";

const browserName = () => ((navigator as unknown as { brave?: unknown }).brave ? "brave" : /Firefox\//.test(navigator.userAgent) ? "firefox" : "other");
function recognitionCtor(): (new () => SR) | null {
  const W = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  if (browserName() !== "other") return null; // present in Brave but never works
  try { if (sessionStorage.getItem("pearl_sr_broken") === "1") return null; } catch {}
  return W.SpeechRecognition || W.webkitSpeechRecognition || null;
}

/** Listens for one thing the person says. */
export function hear(opts: HearOptions = {}): HearHandle {
  if (!window.isSecureContext) return failed("The microphone only works on https or on localhost. Open Pearl OS through its https address.");
  const Ctor = recognitionCtor();
  return Ctor ? hearWithBrowser(Ctor, opts) : hearWithRecorder(opts);
}

const failed = (message: string): HearHandle => ({ stop() {}, cancel() {}, done: Promise.reject(new Error(message)) });

function hearWithBrowser(Ctor: new () => SR, opts: HearOptions): HearHandle {
  let rec: SR | null = new Ctor();
  let fallback: HearHandle | null = null, cancelled = false;
  const done = new Promise<string>((resolve, reject) => {
    let finalText = "", err = "";
    rec!.lang = "en-GB"; rec!.continuous = false; rec!.interimResults = true;
    rec!.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) { if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript; }
      opts.onPartial?.((finalText + " " + interim).trim());
    };
    rec!.onerror = (e) => { err = e.error; };
    rec!.onend = () => {
      rec = null;
      if (cancelled) return reject(new Error("cancelled"));
      if (finalText.trim()) return resolve(finalText.trim());
      if (err === "network" || err === "service-not-allowed") {
        // this browser cannot reach a speech service: remember that and use the recorder from now on
        try { sessionStorage.setItem("pearl_sr_broken", "1"); } catch {}
        fallback = hearWithRecorder(opts);
        return fallback.done.then(resolve, reject);
      }
      if (err && err !== "no-speech" && err !== "aborted") return reject(new Error(MIC_HELP[err] ?? `Voice typing stopped: ${err}`));
      resolve("");
    };
    try { rec!.start(); opts.onState?.("listening"); } catch { reject(new Error("The microphone could not start. Reload the page and try again.")); }
  });
  return { stop() { if (fallback) fallback.stop(); else rec?.stop(); }, cancel() { cancelled = true; if (fallback) fallback.cancel(); else rec?.abort(); }, done };
}

/** Records until the person stops talking, then has the recording turned into text. */
function hearWithRecorder(opts: HearOptions): HearHandle {
  let finish: (useIt: boolean) => void = () => {};
  const done = (async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("This browser cannot record from the microphone.");
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { const n = (e as Error).name; throw new Error(n === "NotAllowedError" ? MIC_HELP["not-allowed"] : n === "NotFoundError" ? MIC_HELP["audio-capture"] : `The microphone could not start: ${(e as Error).message}`); }
    const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
    const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const ctx = new AudioContext();
    await ctx.resume().catch(() => {}); // some browsers start it paused
    const analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    opts.onState?.("listening");

    const spoke = await new Promise<boolean>((resolve) => {
      const started = performance.now();
      let noise = 0.008, voiceMs = 0, lastVoice = 0, heardSpeech = false, last = started, ended = false;
      const end = (useIt: boolean) => { if (ended) return; ended = true; clearInterval(timer); resolve(useIt); };
      finish = (useIt) => end(useIt && (heardSpeech || performance.now() - started > 700));
      const timer = setInterval(() => {
        const now = performance.now(), dt = now - last; last = now;
        analyser.getFloatTimeDomainData(buf);
        let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length);
        opts.onLevel?.(Math.min(1, rms * 9));
        const talking = rms > Math.max(0.018, noise * 3);
        if (!talking) noise = noise * 0.95 + rms * 0.05; // follow the room's background noise
        if (talking) { voiceMs += dt; lastVoice = now; if (voiceMs > 180) heardSpeech = true; } else if (!heardSpeech) voiceMs = Math.max(0, voiceMs - dt);
        if (heardSpeech && now - lastVoice > 1300) end(true); // a pause after speaking: they have finished
        else if (!heardSpeech && now - started > 8000) end(false); // nobody spoke
        else if (now - started > 45000) end(heardSpeech); // long enough
      }, 50);
      rec.start(250);
    });

    const blob = await new Promise<Blob>((resolve) => { rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || type || "audio/webm" })); try { rec.stop(); } catch { resolve(new Blob(chunks)); } });
    stream.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
    opts.onLevel?.(0);
    if (!spoke) return "";
    opts.onState?.("transcribing");
    const r = await fetch("/api/stt", { method: "POST", headers: { "content-type": (blob.type || "audio/webm").split(";")[0] }, body: blob });
    const j = (await r.json().catch(() => null)) as { text?: string; error?: string } | null;
    if (r.status === 409) throw new Error(NEEDS_KEY);
    if (!r.ok) throw new Error(j?.error ?? "Voice typing failed.");
    const text = (j?.text ?? "").trim();
    opts.onPartial?.(text);
    return text;
  })();
  let cancelled = false;
  const guarded = done.then((t) => { if (cancelled) throw new Error("cancelled"); return t; });
  return { stop() { finish(true); }, cancel() { cancelled = true; finish(false); }, done: guarded };
}

/* ---------------- speaking ---------------- */

let audio: HTMLAudioElement | null = null;
let speakRun = 0;
const keep: SpeechSynthesisUtterance[] = []; // Chrome forgets utterances it is still speaking unless something holds on to them

export function stopSpeaking() {
  speakRun++;
  audio?.pause(); audio = null;
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  keep.length = 0;
}

/** What gets read out: no code, links or markdown symbols. */
export const speakable = (content: string) => content.replace(/```[\s\S]*?```/g, " code block. ").replace(/https?:\/\/\S+/g, " link ").replace(/[*#`_>|]/g, "").replace(/\s+/g, " ").trim().slice(0, 1500);

/** Reads text out loud and resolves when it has finished (or was stopped). Uses Fish Audio when connected, otherwise the browser voice. */
export async function speak(content: string): Promise<void> {
  const plain = speakable(content);
  stopSpeaking();
  if (!plain) return;
  const run = speakRun;
  try {
    const r = await fetch("/api/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: plain }) });
    if (run !== speakRun) return;
    if (r.status === 200) {
      const url = URL.createObjectURL(await r.blob());
      const a = new Audio(url); audio = a;
      await new Promise<void>((resolve) => { a.onended = a.onerror = a.onpause = () => resolve(); a.play().catch(() => resolve()); });
      URL.revokeObjectURL(url);
      if (audio === a) audio = null;
      return;
    }
  } catch { /* fall back to the browser voice */ }
  if (run !== speakRun || !("speechSynthesis" in window)) return;
  // Chrome cuts long speech off after about 15 seconds, so speak a sentence or two at a time
  const parts = plain.match(/[^.!?]+[.!?]*\s*/g)?.reduce<string[]>((acc, p) => { if (acc.length && (acc[acc.length - 1] + p).length < 180) acc[acc.length - 1] += p; else acc.push(p); return acc; }, []) ?? [plain];
  const voices = speechSynthesis.getVoices();
  const voice = voices.find((v) => v.lang === "en-GB" && /Google|Daniel|Serena|Kate|Arthur/i.test(v.name)) ?? voices.find((v) => v.lang === "en-GB") ?? voices.find((v) => v.lang.startsWith("en"));
  await new Promise((r) => setTimeout(r, 80)); // speaking straight after a cancel is silently dropped by Chrome
  if (run !== speakRun) return;
  await new Promise<void>((resolve) => {
    let ended = false;
    const end = () => { if (ended) return; ended = true; clearInterval(watch); resolve(); };
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? "en-GB";
      if (i === parts.length - 1) { u.onend = end; u.onerror = end; }
      keep.push(u);
      speechSynthesis.speak(u);
    });
    // the end event is not always delivered, so also watch for the voice going quiet
    const begun = Date.now();
    const watch = setInterval(() => {
      if (run !== speakRun) return end();
      if (Date.now() - begun > 1500 && !speechSynthesis.speaking && !speechSynthesis.pending) end();
      if (speechSynthesis.paused) speechSynthesis.resume();
    }, 250);
  });
  keep.length = 0;
}
