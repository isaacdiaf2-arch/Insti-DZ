import { HttpError, type ChatMessage, type Provider, type ProviderRequest, type ProviderResponse, type ToolCall } from "./types.ts";

async function postJson(fetchFn: typeof fetch, url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<any> {
  let res: Response;
  try {
    res = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal, redirect: "error" });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new HttpError(502, "provider_unreachable");
  }
  if (!res.ok) throw new HttpError(502, `provider_error_${res.status}`); // body intentionally not forwarded
  return res.json();
}

const safeJson = (s: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};

/** Anthropic Messages API. */
export class AnthropicProvider implements Provider {
  private o: { apiKey: string; model: string; baseUrl?: string; fetchFn?: typeof fetch };
  constructor(o: { apiKey: string; model: string; baseUrl?: string; fetchFn?: typeof fetch }) {
    this.o = o;
  }

  toBody(req: ProviderRequest) {
    const messages: any[] = [];
    for (const m of req.messages) {
      if (m.role === "user") messages.push({ role: "user", content: m.content });
      else if (m.role === "assistant") {
        const content: any[] = [];
        if (m.content) content.push({ type: "text", text: m.content });
        for (const c of m.toolCalls ?? []) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.input });
        messages.push({ role: "assistant", content });
      } else {
        const block = { type: "tool_result", tool_use_id: m.toolCallId, content: m.content };
        const last = messages[messages.length - 1];
        if (last?.role === "user" && Array.isArray(last.content)) last.content.push(block);
        else messages.push({ role: "user", content: [block] });
      }
    }
    return {
      model: this.o.model,
      max_tokens: 1024,
      system: req.system,
      messages,
      tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
    };
  }

  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    const data = await postJson(
      this.o.fetchFn ?? fetch,
      `${(this.o.baseUrl ?? "https://api.anthropic.com").replace(/\/+$/, "")}/v1/messages`,
      { "x-api-key": this.o.apiKey, "anthropic-version": "2023-06-01" },
      this.toBody(req),
      req.signal,
    );
    const blocks: any[] = Array.isArray(data?.content) ? data.content : [];
    return {
      text: blocks.filter((b) => b.type === "text").map((b) => String(b.text)).join(""),
      toolCalls: blocks.filter((b) => b.type === "tool_use").map((b): ToolCall => ({ id: String(b.id), name: String(b.name), input: (b.input ?? {}) as Record<string, unknown> })),
    };
  }
}

/** Any OpenAI-compatible endpoint (Ollama, vLLM, ...) for local deployment. */
export class OpenAiCompatibleProvider implements Provider {
  private o: { baseUrl: string; model: string; apiKey?: string; fetchFn?: typeof fetch };
  constructor(o: { baseUrl: string; model: string; apiKey?: string; fetchFn?: typeof fetch }) {
    this.o = o;
  }

  toBody(req: ProviderRequest) {
    const messages: any[] = [{ role: "system", content: req.system }];
    for (const m of req.messages as ChatMessage[]) {
      if (m.role === "user") messages.push({ role: "user", content: m.content });
      else if (m.role === "assistant")
        messages.push({
          role: "assistant",
          content: m.content || null,
          ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input) } })) } : {}),
        });
      else messages.push({ role: "tool", tool_call_id: m.toolCallId, content: m.content });
    }
    return {
      model: this.o.model,
      messages,
      tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
    };
  }

  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    const data = await postJson(
      this.o.fetchFn ?? fetch,
      `${this.o.baseUrl.replace(/\/+$/, "")}/chat/completions`,
      this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {},
      this.toBody(req),
      req.signal,
    );
    const msg = data?.choices?.[0]?.message ?? {};
    return {
      text: typeof msg.content === "string" ? msg.content : "",
      toolCalls: (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).map((c: any): ToolCall => ({ id: String(c.id), name: String(c?.function?.name), input: safeJson(String(c?.function?.arguments ?? "{}")) })),
    };
  }
}
