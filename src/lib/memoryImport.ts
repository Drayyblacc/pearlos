import "server-only";
import { getSettings } from "./settings";
import { chat, type Provider } from "./ai/providers";
import { agentModel, parseJson } from "./agent/inbox";

export type Scope = "BUSINESS" | "PERSONAL";
export type ReviewFact = { text: string; keep: boolean; scope: Scope; note?: string };
export type Question = { q: string; why?: string };

const MAX_REVIEW = 150;

/** Turns pasted memory from another assistant (lines, bullets, markdown or JSON) into single facts. */
export function parseFacts(raw: string): string[] {
  const text = raw.replace(/\r/g, "").trim();
  const items: string[] = [];
  if (/^[[{]/.test(text)) {
    try {
      const j = JSON.parse(text);
      const walk = (v: unknown): void => {
        if (typeof v === "string") items.push(v);
        else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") {
          const o = v as Record<string, unknown>;
          const val = o.content ?? o.memory ?? o.text ?? o.fact ?? o.value;
          if (typeof val === "string") items.push(val); else Object.values(o).forEach(walk);
        }
      };
      walk(j);
    } catch { /* not JSON after all */ }
  }
  if (!items.length) {
    let inFront = false;
    for (const line of text.split("\n")) {
      const l = line.trim();
      if (l === "---") { inFront = !inFront; continue; }
      if (inFront || !l || l.startsWith("#") || /^[=_*-]{3,}$/.test(l)) continue;
      if (/:$/.test(l) && l.length < 60) continue; // section header such as "Work:"
      items.push(l);
    }
  }
  const seen = new Set<string>();
  return items
    .map((s) => s.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, "").replace(/^\[(?:stated|observed|inferred)\]\s*/i, "").replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 6)
    .map((s) => s.slice(0, 1000))
    .filter((s) => { const k = s.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 1000);
}

async function modelFor(scope: Scope): Promise<{ provider: Provider; model: string }> {
  const s = await getSettings();
  if (scope === "PERSONAL" && s.ai.personalLocalOnly) return { provider: "ollama", model: s.ai.models.ollama };
  return agentModel();
}

/**
 * The assistant reads the pasted memory, tidies each fact, says which ones are stale or not worth keeping,
 * suggests business or personal for each, and asks the owner the questions it needs answered.
 */
export async function reviewFacts(facts: string[], scope: Scope, from: string, userName: string) {
  const head = facts.slice(0, MAX_REVIEW), rest = facts.slice(MAX_REVIEW);
  const base: ReviewFact[] = facts.map((text) => ({ text, keep: true, scope }));
  const { provider, model } = await modelFor(scope);
  const system = [
    "MEMORYIMPORT",
    `You are helping ${userName} move what another assistant (${from}) remembered about them into Pearl OS, their business and personal system.`,
    `They chose to file this import as ${scope.toLowerCase()}.`,
    "For each numbered fact: rewrite it as one short, clear statement in the third person about the user (keep names, numbers and dates exactly), decide whether it is worth keeping (drop greetings, one off chit chat, instructions aimed at the old assistant, and anything plainly out of date), and say whether it is business or personal.",
    "Then write up to 6 short questions you need answered to understand the user properly: unclear facts, facts that contradict each other, facts that may be out of date, and anything important that seems to be missing. Ask about specifics, never generic questions.",
    'Reply with JSON only: {"facts":[{"i":1,"text":"...","keep":true,"scope":"business","note":"why, only if dropped or unsure"}],"questions":[{"q":"...","why":"..."}]}',
  ].join("\n");
  const userMsg = head.map((f, i) => `${i + 1}. ${f}`).join("\n");
  try {
    const r = await chat({ provider, model, system, turns: [{ role: "user", content: userMsg }], tools: [], signal: AbortSignal.timeout(180_000) });
    const j = parseJson(r.text) as { facts?: { i?: number; text?: string; keep?: boolean; scope?: string; note?: string }[]; questions?: { q?: string; why?: string }[] } | null;
    if (!j) return { facts: base, questions: [] as Question[], model, aiError: "The assistant did not return a usable review, so the facts are shown as pasted." };
    const reviewed = head.map((orig, idx) => {
      const f = j.facts?.find((x) => x.i === idx + 1) ?? j.facts?.[idx];
      return {
        text: (f?.text ?? orig).toString().slice(0, 1000) || orig,
        keep: f?.keep !== false,
        scope: (f?.scope ?? "").toString().toLowerCase().startsWith("pers") ? "PERSONAL" : f?.scope ? "BUSINESS" : scope,
        note: f?.note ? String(f.note).slice(0, 200) : undefined,
      } as ReviewFact;
    });
    const questions = (j.questions ?? []).filter((q) => q?.q).slice(0, 6).map((q) => ({ q: String(q.q).slice(0, 300), why: q.why ? String(q.why).slice(0, 200) : undefined }));
    return { facts: [...reviewed, ...rest.map((text) => ({ text, keep: true, scope }))], questions, model, aiError: "" };
  } catch (e) {
    return { facts: base, questions: [] as Question[], model, aiError: `The assistant could not review it (${(e as Error).message}), so the facts are shown as pasted.` };
  }
}

/** Turns the owner's answers into memory facts. Falls back to "question: answer" if no AI is available. */
export async function answersToFacts(answers: { q: string; a: string }[], scope: Scope, userName: string): Promise<string[]> {
  const given = answers.filter((x) => x.a.trim());
  if (!given.length) return [];
  const fallback = given.map((x) => `${x.q.replace(/\?$/, "")}: ${x.a.trim()}`);
  try {
    const { provider, model } = await modelFor(scope);
    const r = await chat({
      provider, model, tools: [], signal: AbortSignal.timeout(120_000),
      system: `MEMORYANSWERS\nTurn each question and ${userName}'s answer into one short factual statement about ${userName} for their memory. Keep names, numbers and dates exactly. If an answer says a fact is wrong or out of date, write the corrected fact. Reply with JSON only: {"facts":["..."]}`,
      turns: [{ role: "user", content: given.map((x, i) => `${i + 1}. Q: ${x.q}\nA: ${x.a}`).join("\n\n") }],
    });
    const j = parseJson(r.text) as { facts?: unknown[] } | null;
    const out = (j?.facts ?? []).map((f) => String(f).trim()).filter((f) => f.length >= 6);
    return out.length ? out.slice(0, 20) : fallback;
  } catch {
    return fallback;
  }
}
