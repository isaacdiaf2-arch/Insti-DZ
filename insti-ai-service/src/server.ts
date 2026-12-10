import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { ApprovalEngine, MemoryApprovalStore } from "./approvals.ts";
import { MemoryAuditStore, type AuditStore } from "./audit.ts";
import { loadConfig, type Config } from "./config.ts";
import { HttpGateway, type Gateway } from "./gateway.ts";
import { MemoryConversationStore, runChat, type ConversationStore } from "./orchestrator.ts";
import { AnthropicProvider, OpenAiCompatibleProvider } from "./providers.ts";
import { RateLimiter } from "./ratelimit.ts";
import { loadPublicKey, verifyToken } from "./token.ts";
import { HttpError, type Provider } from "./types.ts";

const MAX_BODY = 32 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AppDeps = {
  config: Pick<Config, "publicKeyPem" | "issuer" | "audience" | "ratePerHour" | "budgetMs">;
  provider: Provider;
  gateway: Gateway;
  audit?: AuditStore;
  conversations?: ConversationStore;
  now?: () => number;
};

function send(res: ServerResponse, status: number, body: unknown) {
  const data = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-length": Buffer.byteLength(data) });
  res.end(data);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, "payload_too_large");
    chunks.push(c as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid_json");
  }
}

export function createApp(deps: AppDeps): Server {
  const key = loadPublicKey(deps.config.publicKeyPem);
  const limiter = new RateLimiter({ perHour: deps.config.ratePerHour, maxInFlightPerUser: 2, maxInFlightGlobal: 32, now: deps.now });
  const audit = deps.audit ?? new MemoryAuditStore();
  const conversations = deps.conversations ?? new MemoryConversationStore();
  const approvals = new ApprovalEngine(new MemoryApprovalStore());

  return createServer(async (req, res) => {
    const abort = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) abort.abort();
    });
    try {
      const url = new URL(req.url ?? "/", "http://x");
      if (req.method === "GET" && url.pathname === "/healthz") return send(res, 200, { status: "ok" }); // no dependency checks on purpose
      if (!(req.method === "POST" && url.pathname === "/v1/chat")) throw new HttpError(404, "not_found");
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "unsupported_media_type");

      const m = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""));
      if (!m) throw new HttpError(401, "unauthorized");
      const token = m[1]!;
      const claims = verifyToken(token, key, { audience: deps.config.audience, issuer: deps.config.issuer, now: deps.now });

      const body = (await readBody(req)) as { message?: unknown; conversation_id?: unknown };
      if (typeof body?.message !== "string" || body.message.trim().length === 0 || body.message.length > 4000) throw new HttpError(400, "invalid_message");
      if (body.conversation_id !== undefined && (typeof body.conversation_id !== "string" || !UUID.test(body.conversation_id))) throw new HttpError(400, "invalid_conversation_id");

      const release = limiter.acquire(claims.sub);
      try {
        const out = await runChat(
          { provider: deps.provider, gateway: deps.gateway, audit, approvals, conversations, budgetMs: deps.config.budgetMs },
          { claims, token, message: body.message, conversationId: body.conversation_id as string | undefined, signal: abort.signal },
        );
        send(res, 200, { conversation_id: out.conversationId, reply: out.reply, drafts: out.drafts, pending_approvals: out.pendingApprovals });
      } finally {
        release();
      }
    } catch (e) {
      if (res.writableEnded || res.destroyed) return;
      if (e instanceof HttpError) return send(res, e.status === 499 ? 400 : e.status, { error: e.code });
      console.error("[insti-ai] unexpected error:", (e as Error)?.message);
      send(res, 500, { error: "internal" });
    }
  });
}

/** Entry point: `node src/server.ts` */
export function startFromEnv(): Server {
  const cfg = loadConfig();
  const provider: Provider =
    cfg.provider.kind === "anthropic"
      ? new AnthropicProvider({ apiKey: cfg.provider.apiKey, model: cfg.provider.model })
      : new OpenAiCompatibleProvider({ baseUrl: cfg.provider.baseUrl, model: cfg.provider.model, apiKey: cfg.provider.apiKey });
  const server = createApp({ config: cfg, provider, gateway: new HttpGateway(cfg.platformBaseUrl) });
  server.listen(cfg.port, cfg.host, () => console.log(`[insti-ai] listening on ${cfg.host}:${cfg.port}`));
  return server;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) startFromEnv();
