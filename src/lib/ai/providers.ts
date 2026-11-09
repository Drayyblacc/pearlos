import "server-only";
import { getSecret, ollamaBase } from "@/lib/secrets";

export type Provider = "ollama" | "anthropic" | "openrouter";
export const PROVIDERS: Record<Provider, { label: string; local: boolean }> = {
  ollama: { label: "Local (Ollama)", local: true },
  anthropic: { label: "Claude API", local: false },
  openrouter: { label: "OpenRouter", local: false },
};

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };
export type ToolCall = { id: string; name: string; args: Record<string, unknown> };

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

export async function providerConfigured(p: Provider) {
  if (p === "anthropic") return !!(await getSecret("ANTHROPIC_API_KEY"));
  if (p === "openrouter") return !!(await getSecret("OPENROUTER_API_KEY"));
  return true;
}

export async function chat(opts: {
  provider: Provider; model: string; system: string; turns: Turn[]; tools: ToolDef[]; signal?: AbortSignal;
}): Promise<ChatResult> {
  if (opts.provider === "anthropic") return anthropicChat(opts);
  return openAiCompatibleChat(opts);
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
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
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

/* ---------------- OpenAI compatible: OpenRouter and Ollama ---------------- */
async function openAiCompatibleChat({ provider, model, system, turns, tools, signal }: Parameters<typeof chat>[0]): Promise<ChatResult> {
  const isOR = provider === "openrouter";
  const base = isOR ? "https://openrouter.ai/api/v1" : `${await ollamaBase()}/v1`;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (isOR) {
    const orKey = await getSecret("OPENROUTER_API_KEY");
    if (!orKey) throw new Error("No OpenRouter key yet. The owner can add it in Settings, Connections.");
    headers.authorization = `Bearer ${orKey}`;
    headers["x-title"] = process.env.NEXT_PUBLIC_APP_NAME || "Pearl OS";
  }
  // qwen3 writes a long hidden reasoning block before every answer; on a laptop that costs 10 to 40 seconds, so switch it off
  const noThink = !isOR && /qwen3/i.test(model);
  const messages: unknown[] = [{ role: "system", content: noThink ? `${system}\n/no_think` : system }];
  for (const t of turns) {
    if (t.role === "user") messages.push({ role: "user", content: t.content });
    else if (t.role === "assistant")
      messages.push({
        role: "assistant",
        content: t.content || "",
        ...(t.toolCalls?.length
          ? { tool_calls: t.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
          : {}),
      });
    else messages.push({ role: "tool", tool_call_id: t.callId, content: t.content });
  }
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    signal,
    headers,
    body: JSON.stringify({
      model, messages,
      tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })),
      ...(isOR ? { usage: { include: true } } : {}),
    }),
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    if (!isOR && res.status === 404) throw new Error(`Local model "${model}" not found. Run: ollama pull ${model}`);
    throw new Error(`${isOR ? "OpenRouter" : "Ollama"} error ${res.status}: ${body}`);
  }
  const j = await res.json();
  const msg = j.choices?.[0]?.message ?? {};
  const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((c: { id?: string; function: { name: string; arguments: string | object } }, i: number) => ({
    id: c.id || `call_${i}_${Date.now()}`,
    name: c.function.name,
    args: typeof c.function.arguments === "string" ? safeJson(c.function.arguments) : c.function.arguments,
  }));
  return {
    text: stripThinking(msg.content ?? ""),
    toolCalls,
    tokensIn: j.usage?.prompt_tokens ?? 0,
    tokensOut: j.usage?.completion_tokens ?? 0,
    costUsd: isOR ? (j.usage?.cost ?? null) : 0,
  };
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
