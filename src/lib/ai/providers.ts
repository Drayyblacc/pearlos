import "server-only";
import { anthropicHeaders, getSecret, ollamaBase } from "@/lib/secrets";
import { geminiPrice } from "./geminiprice";

export const PROVIDER_IDS = ["ollama", "anthropic", "openrouter", "gemini"] as const;
export type Provider = (typeof PROVIDER_IDS)[number];
export const PROVIDERS: Record<Provider, { label: string; local: boolean }> = {
  ollama: { label: "Local (Ollama)", local: true },
  anthropic: { label: "Claude API", local: false },
  openrouter: { label: "OpenRouter", local: false },
  gemini: { label: "Gemini API", local: false },
};

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };
/** extra: anything the provider attached to the call that it wants handed back untouched with the result (Gemini's thought signature). */
export type ToolCall = { id: string; name: string; args: Record<string, unknown>; extra?: unknown };

/** Provider neutral conversation turn. */
export type Turn =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; callId: string; name: string; content: string };

export type ChatResult = { text: string; toolCalls: ToolCall[]; tokensIn: number; tokensOut: number; costUsd: number | null };

// Estimated USD per million tokens [input, output]. OpenRouter reports its own cost.
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [1, 5],
  "claude-sonnet-5-5": [3, 15],
  "claude-opus-5-5": [5, 25],
};

export const GEMINI_BASE = (process.env.PEARL_GEMINI_BASE || "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/$/, "");

export async function providerConfigured(p: Provider) {
  if (p === "anthropic") return !!(await getSecret("ANTHROPIC_API_KEY"));
  if (p === "openrouter") return !!(await getSecret("OPENROUTER_API_KEY"));
  if (p === "gemini") return !!(await getSecret("GEMINI_API_KEY"));
  return true;
}

export async function chat(opts: {
  provider: Provider; model: string; system: string; turns: Turn[]; tools: ToolDef[]; signal?: AbortSignal;
}): Promise<ChatResult> {
  if (opts.provider === "anthropic") return anthropicChat(opts);
  if (opts.provider === "ollama") return ollamaChat(opts);
  return openAiCompatibleChat(opts);
}

/* ---------------- Local models through Ollama's own API ---------------- */
// The OpenAI style address ignores the memory size setting and falls back to a 4,096 token window, which a chat with
// tools and history overflows. The native address lets each request set it, keep the model loaded, switch off hidden
// reasoning, and stream, so a slow laptop is only stopped when it has truly stalled, not at a fixed three minutes.
export const LOCAL_CTX = Number(process.env.OLLAMA_NUM_CTX) || 8192;
const LOCAL_REPLY = 1500; // tokens kept free for the answer
const CHARS_PER_TOKEN = 3.2; // cautious: real text is nearer 4
// how long to wait for the first word, between words, and in total (PEARL_LOCAL_PATIENCE is for tests only)
const [FIRST_WORD_MS, STALL_MS, TOTAL_MS] = (process.env.PEARL_LOCAL_PATIENCE ?? "240000,75000,480000").split(",").map(Number);

export class LocalSlow extends Error {
  constructor(public stage: "start" | "stall" | "total", public chars: number) { super(`local model timeout (${stage})`); }
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n[shortened]` : s);

/**
 * Makes a conversation fit a small local model. Keeps the newest turns, shortens long old ones
 * (a cloud model's answers are often several pages), and drops the oldest when the total is still too big.
 */
export function fitLocal(system: string, turns: Turn[], toolChars: number) {
  const budget = Math.floor((LOCAL_CTX - LOCAL_REPLY) * CHARS_PER_TOKEN) - system.length - toolChars;
  const last = turns.length - 1;
  let out: Turn[] = turns.map((t, i) => {
    if (i === last) return { ...t, content: clip(t.content, Math.max(2000, budget - 400)) };
    // results of tools called in this same answer are needed in full-ish; anything older is background
    const recent = i >= last - 3;
    return { ...t, content: clip(t.content, t.role === "tool" ? (recent ? 4000 : 800) : recent ? 2500 : 1200) };
  });
  const size = (x: Turn[]) => x.reduce((n, t) => n + t.content.length + (t.role === "assistant" && t.toolCalls ? JSON.stringify(t.toolCalls).length : 0) + 20, 0);
  while (out.length > 1 && size(out) > budget) {
    out = out.slice(1);
    // never start on a tool result or a tool request whose other half was just dropped
    while (out.length > 1 && (out[0].role === "tool" || (out[0].role === "assistant" && out[0].toolCalls?.length))) out = out.slice(1);
  }
  return { turns: out, dropped: turns.length - out.length };
}

async function ollamaChat({ model, system, turns, tools }: Parameters<typeof chat>[0]): Promise<ChatResult> {
  const base = await ollamaBase();
  // qwen3 and other reasoning models write a long hidden block before every answer; on a laptop that costs 10 to 40 seconds
  const thinker = /qwen3|qwq|deepseek-r1|gpt-oss/i.test(model);
  const sys = /qwen3/i.test(model) ? `${system}\n/no_think` : system;
  const toolDefs = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const fitted = fitLocal(sys, turns, JSON.stringify(toolDefs).length);
  const messages: unknown[] = [{ role: "system", content: sys }];
  for (const t of fitted.turns) {
    if (t.role === "user") messages.push({ role: "user", content: t.content });
    else if (t.role === "assistant") messages.push({ role: "assistant", content: t.content || "", ...(t.toolCalls?.length ? { tool_calls: t.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.args } })) } : {}) });
    else messages.push({ role: "tool", tool_name: t.name, content: t.content });
  }

  const attempt = async (withTools: boolean, withThink: boolean): Promise<ChatResult> => {
    const ctl = new AbortController();
    let why: "start" | "stall" | "total" = "start", got = 0;
    let timer = setTimeout(() => ctl.abort(), FIRST_WORD_MS);
    const cap = setTimeout(() => { why = "total"; ctl.abort(); }, TOTAL_MS);
    try {
      const res = await fetch(`${base}/api/chat`, {
        method: "POST", signal: ctl.signal, headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model, messages, stream: true, keep_alive: "30m",
          ...(withTools && toolDefs.length ? { tools: toolDefs } : {}),
          ...(withThink && thinker ? { think: false } : {}),
          options: { num_ctx: LOCAL_CTX, num_predict: LOCAL_REPLY },
        }),
      });
      if (!res.ok || !res.body) {
        const body = (await res.text().catch(() => "")).slice(0, 300);
        if (res.status === 404) throw new Error(`Local model "${model}" not found. Run: ollama pull ${model}`);
        if (withTools && /does not support tools/i.test(body)) return attempt(false, withThink);
        if (withThink && /think/i.test(body)) return attempt(withTools, false);
        throw new Error(`Ollama error ${res.status}: ${body}`);
      }
      let text = "", tin = 0, tout = 0, buf = "";
      const calls: ToolCall[] = [];
      const dec = new TextDecoder();
      const take = (line: string) => {
        if (!line.trim()) return;
        const j = JSON.parse(line);
        if (j.error) throw new Error(`Ollama error: ${String(j.error).slice(0, 300)}`);
        if (j.message?.content) { text += j.message.content; got += j.message.content.length; }
        for (const c of j.message?.tool_calls ?? []) calls.push({ id: `call_${calls.length}_${Date.now()}`, name: c.function?.name, args: typeof c.function?.arguments === "string" ? safeJson(c.function.arguments) : c.function?.arguments ?? {} });
        if (j.done) { tin = j.prompt_eval_count ?? 0; tout = j.eval_count ?? 0; }
      };
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        // anything arriving, even hidden reasoning, proves the model is alive
        clearTimeout(timer); why = "stall"; timer = setTimeout(() => ctl.abort(), STALL_MS);
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) { take(buf.slice(0, nl)); buf = buf.slice(nl + 1); }
      }
      take(buf);
      return { text: stripThinking(text), toolCalls: calls.filter((c) => c.name), tokensIn: tin, tokensOut: tout, costUsd: 0 };
    } catch (e) {
      if (ctl.signal.aborted) throw new LocalSlow(why, got);
      throw e;
    } finally { clearTimeout(timer); clearTimeout(cap); }
  };
  try {
    return await attempt(true, true);
  } catch (e) {
    const m = (e as Error).message ?? "";
    // an Ollama too old for this address, or one that rejects the request shape, still gets an answer the old way
    if (e instanceof LocalSlow || !/^Ollama error (400|405|501)/.test(m)) throw e;
    return openAiCompatibleChat({ provider: "ollama", model, system, turns: fitted.turns, tools, signal: AbortSignal.timeout(TOTAL_MS) });
  }
}

/* ---------------- Anthropic Messages API ---------------- */
async function anthropicChat({ model, system, turns, tools, signal }: Parameters<typeof chat>[0]): Promise<ChatResult> {
  const key = await getSecret("ANTHROPIC_API_KEY");
  if (!key) throw new Error("No Claude API key yet. The owner can add it in Settings, Connections.");
  const messages: { role: "user" | "assistant"; content: unknown }[] = [];
  for (const t of turns) {
    if (t.role === "user") messages.push({ role: "user", content: t.content });
    else if (t.role === "assistant") {
      const blocks: unknown[] = [];
      if (t.content) blocks.push({ type: "text", text: t.content });
      for (const c of t.toolCalls ?? []) blocks.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
      messages.push({ role: "assistant", content: blocks });
    } else {
      const block = { type: "tool_result", tool_use_id: t.callId, content: t.content };
      const last = messages[messages.length - 1];
      if (last && last.role === "user" && Array.isArray(last.content)) (last.content as unknown[]).push(block);
      else messages.push({ role: "user", content: [block] });
    }
  }
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal,
    headers: await anthropicHeaders(key),
    body: JSON.stringify({
      model, system, max_tokens: 4096, messages,
      tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
    }),
  });
  if (!res.ok) throw new Error(`Claude API error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = await res.json();
  const text = j.content.filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n");
  const toolCalls = j.content
    .filter((b: { type: string }) => b.type === "tool_use")
    .map((b: { id: string; name: string; input: Record<string, unknown> }) => ({ id: b.id, name: b.name, args: b.input }));
  const tin = j.usage?.input_tokens ?? 0, tout = j.usage?.output_tokens ?? 0;
  const p = PRICES[model];
  return { text, toolCalls, tokensIn: tin, tokensOut: tout, costUsd: p ? (tin * p[0] + tout * p[1]) / 1e6 : null };
}

/* ---------------- OpenAI compatible: OpenRouter, Gemini and Ollama ---------------- */
async function openAiCompatibleChat({ provider, model, system, turns, tools, signal }: Parameters<typeof chat>[0]): Promise<ChatResult> {
  const isOR = provider === "openrouter", isGem = provider === "gemini";
  const base = isOR ? "https://openrouter.ai/api/v1" : isGem ? GEMINI_BASE : `${await ollamaBase()}/v1`;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (isGem) {
    const gKey = await getSecret("GEMINI_API_KEY");
    if (!gKey) throw new Error("No Gemini API key yet. The owner can add it in Settings, Connections.");
    headers.authorization = `Bearer ${gKey}`;
  }
  if (isOR) {
    const orKey = await getSecret("OPENROUTER_API_KEY");
    if (!orKey) throw new Error("No OpenRouter key yet. The owner can add it in Settings, Connections.");
    headers.authorization = `Bearer ${orKey}`;
    headers["x-title"] = process.env.NEXT_PUBLIC_APP_NAME || "Pearl OS";
  }
  // qwen3 writes a long hidden reasoning block before every answer; on a laptop that costs 10 to 40 seconds, so switch it off
  const noThink = !isOR && !isGem && /qwen3/i.test(model);
  const messages: unknown[] = [{ role: "system", content: noThink ? `${system}\n/no_think` : system }];
  for (const t of turns) {
    if (t.role === "user") messages.push({ role: "user", content: t.content });
    else if (t.role === "assistant")
      messages.push({
        role: "assistant",
        content: t.content || "",
        ...(t.toolCalls?.length
          // Gemini signs each tool request and refuses the next step unless the signature comes back exactly as it was sent
          ? { tool_calls: t.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) }, ...(c.extra !== undefined ? { extra_content: c.extra } : {}) })) }
          : {}),
      });
    else messages.push({ role: "tool", tool_call_id: t.callId, content: t.content });
  }
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    signal,
    headers,
    body: JSON.stringify({
      model: isGem ? model.replace(/^models\//, "") : model, messages,
      // Gemini refuses an empty list of tools, so it is left out when there are none
      ...(tools.length || !isGem ? { tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
      ...(isOR ? { usage: { include: true } } : {}),
    }),
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    if (!isOR && res.status === 404) throw new Error(`Local model "${model}" not found. Run: ollama pull ${model}`);
    if (isGem) throw new Error(geminiProblem(res.status, body, model));
    throw new Error(`${isOR ? "OpenRouter" : "Ollama"} error ${res.status}: ${body}`);
  }
  const j = await res.json();
  const msg = j.choices?.[0]?.message ?? {};
  const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((c: { id?: string; extra_content?: unknown; function: { name: string; arguments: string | object } }, i: number) => ({
    id: c.id || `call_${i}_${Date.now()}`,
    name: c.function.name,
    args: typeof c.function.arguments === "string" ? safeJson(c.function.arguments) : c.function.arguments,
    ...(c.extra_content !== undefined ? { extra: c.extra_content } : {}),
  }));
  const tin = j.usage?.prompt_tokens ?? 0;
  // Gemini thinks before it answers and bills that thinking as output, though it is not always counted in completion_tokens
  const tout = isGem ? Math.max(j.usage?.completion_tokens ?? 0, (j.usage?.total_tokens ?? 0) - tin) : j.usage?.completion_tokens ?? 0;
  const gp = isGem ? geminiPrice(model) : null;
  return {
    text: stripThinking(typeof msg.content === "string" ? msg.content : ""),
    toolCalls,
    tokensIn: tin,
    tokensOut: tout,
    costUsd: isOR ? (j.usage?.cost ?? null) : isGem ? (gp ? (tin * gp[0] + tout * gp[1]) / 1e6 : null) : 0,
  };
}

/** Google's error turned into something a person can act on. */
function geminiProblem(status: number, body: string, model: string) {
  let said = body;
  try { const j = JSON.parse(body); said = (Array.isArray(j) ? j[0] : j)?.error?.message ?? body; } catch { /* not JSON, keep the text */ }
  said = String(said).slice(0, 240);
  if (status === 404) return `Gemini does not know the model "${model}". Press Test on the Gemini card in Settings, Connections to see the models your key can use.`;
  if (status === 429) return `Gemini says the limit for this key is reached (free keys have a small daily allowance): ${said}`;
  if (status === 401 || status === 403 || /API key not valid/i.test(said)) return `Gemini refused the key: ${said}`;
  return `Gemini error ${status}: ${said}`;
}

/** The chat models a Gemini key can use, newest names first. Empty when there is no key or Google cannot be reached. */
export async function geminiModels(): Promise<string[]> {
  const key = await getSecret("GEMINI_API_KEY");
  if (!key) return [];
  const r = await fetch(`${GEMINI_BASE}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(geminiProblem(r.status, (await r.text()).slice(0, 300), ""));
  const j = await r.json();
  return ((j.data ?? []) as { id: string }[]).map((m) => String(m.id).replace(/^models\//, ""))
    .filter((id) => /^gemini-/.test(id) && !/embedding|image|tts|audio|live|veo|imagen|robotics|computer-use|omni/i.test(id))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

function safeJson(s: string) {
  try { return JSON.parse(s || "{}"); } catch { return {}; }
}
// Qwen and DeepSeek local models may emit <think> blocks
const stripThinking = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/g, "").trim();

export async function ollamaModels(): Promise<string[]> {
  try {
    const r = await fetch(`${await ollamaBase()}/api/tags`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return [];
    const j = await r.json();
    return (j.models ?? []).map((m: { name: string }) => m.name);
  } catch {
    return [];
  }
}
