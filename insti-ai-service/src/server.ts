import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { ApprovalEngine, MemoryApprovalStore } from "./approvals.ts";
import { MemoryAuditStore, type AuditStore } from "./audit.ts";
import { loadConfig, type Config } from "./config.ts";
import { HttpGateway, type Gateway } from "./gateway.ts";
import { MemoryConversationStore, runChat, type ConversationStore } from "./orchestrator.ts";
import { AnthropicProvider, OpenAiCompatibleProvider } from "./providers.ts";
import { RateLimiter } from "./ratelimit.ts";
import { PiiMap } from "./redact.ts";
import { loadPublicKey, verifyToken } from "./token.ts";
import { HttpError, type Claims, type Provider } from "./types.ts";
import { ApprovalExecutor, ActionRegistry } from "./brain/executor.ts";
import { InstitutionalContextEngine } from "./brain/context.ts";
import { KnowledgeEngine } from "./brain/knowledge.ts";
import { InMemoryMemoryStore, MemoryEngine, type MemoryLevel } from "./brain/memory.ts";
import { MODE_DEFS, modesFor } from "./brain/modes.ts";
import { scan } from "./brain/monitor.ts";
import { AGENTS } from "./agents.ts";
import { allowedTools, domainCoverage } from "./tools.ts";

const MAX_BODY = 32 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AppDeps = {
  config: Pick<Config, "publicKeyPem" | "issuer" | "audience" | "ratePerHour" | "budgetMs">;
  provider: Provider;
  gateway: Gateway;
  audit?: AuditStore;
  conversations?: ConversationStore;
  memory?: MemoryEngine;
  actions?: ActionRegistry;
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
  const memory = deps.memory ?? new MemoryEngine(new InMemoryMemoryStore(), { now: deps.now, audit: (event, c, detail) => audit.append({ userId: c.sub, institutionId: c.inst, role: c.role, event, status: "ok", detail }) });
  const actions = deps.actions ?? new ActionRegistry();
  const knowledge = new KnowledgeEngine();
  const context = new InstitutionalContextEngine(memory);
  const executor = new ApprovalExecutor(approvals, actions, audit, deps.now);

  return createServer(async (req, res) => {
    const abort = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) abort.abort();
    });
    try {
      const url = new URL(req.url ?? "/", "http://x");
      if (req.method === "GET" && url.pathname === "/healthz") return send(res, 200, { status: "ok" }); // no dependency checks on purpose
      const route = `${req.method} ${url.pathname}`;
      const approvalId = /^\/v1\/approvals\/([0-9a-f-]{36})$/i.exec(url.pathname)?.[1];
      const memoryId = /^\/v1\/memory\/([0-9a-f-]{36})$/i.exec(url.pathname)?.[1];
      const known = ["POST /v1/chat", "GET /v1/capabilities", "POST /v1/monitor/scan", "GET /v1/memory", "POST /v1/memory", "DELETE /v1/memory"];
      if (!(known.includes(route) || (req.method === "POST" && approvalId) || (memoryId && (req.method === "PATCH" || req.method === "DELETE")))) throw new HttpError(404, "not_found");
      if (req.method !== "GET" && req.method !== "DELETE" && !String(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "unsupported_media_type");

      const m = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""));
      if (!m) throw new HttpError(401, "unauthorized");
      const token = m[1]!;
      const claims = verifyToken(token, key, { audience: deps.config.audience, issuer: deps.config.issuer, now: deps.now });
      const gatewayCall = (tool: string, args: Record<string, unknown>) => deps.gateway.call(tool, args, token, abort.signal);

      if (route === "GET /v1/capabilities") {
        // What the UI may show: nothing outside the role's permissions.
        const agent = AGENTS[claims.role];
        const tools = allowedTools(agent.tools, claims.role, claims.scopes, { executors: actions.names() });
        return send(res, 200, {
          role: claims.role,
          modes: modesFor(claims.role).map((id) => ({ id, domains: MODE_DEFS[id].domains })),
          tools: tools.map((t) => ({ name: t.name, domains: t.domains, description: t.description, needs_approval: !!t.sensitive })),
          domains: domainCoverage(claims.role, actions.names()),
          limits: { read_only_until_approved: true, rate_per_hour: deps.config.ratePerHour, memory_retention_days: { institutional: 365, conversational: 30 } },
          can_write_institution_memory: claims.role === "institution_admin",
        });
      }

      if (route === "POST /v1/monitor/scan") {
        if (!modesFor(claims.role).includes("monitor")) throw new HttpError(403, "mode_not_allowed");
        const release = limiter.acquire(claims.sub);
        try {
          const r = await scan({ gatewayCall, role: claims.role, now: deps.now ?? Date.now });
          await audit.append({ userId: claims.sub, institutionId: claims.inst, role: claims.role, event: "monitor_scan", status: "ok", detail: { alerts: r.alerts.length, failed: r.failed.length } });
          return send(res, 200, r);
        } finally {
          release();
        }
      }

      if (approvalId) {
        const body = (await readBody(req)) as { decision?: unknown; confirm?: unknown };
        if (body.decision !== "approve" && body.decision !== "reject") throw new HttpError(400, "invalid_decision");
        if (body.confirm !== undefined && typeof body.confirm !== "string") throw new HttpError(400, "invalid_confirm");
        const out = await executor.decide({ approvalId, decision: body.decision, confirm: body.confirm as string | undefined }, { claims, token, gatewayCall, signal: abort.signal });
        return send(res, 200, out);
      }

      if (url.pathname === "/v1/memory" || memoryId) {
        if (req.method === "GET") {
          const level = url.searchParams.get("level") as MemoryLevel | null;
          if (level && !["general", "institutional", "conversational"].includes(level)) throw new HttpError(400, "invalid_level");
          const rows = await memory.recall(claims, { level: level ?? undefined });
          return send(res, 200, { entries: rows.map((e) => ({ id: e.id, level: e.level, key: e.key, value: e.value, version: e.version, updated_at: new Date(e.updatedAt).toISOString(), expires_at: new Date(e.expiresAt).toISOString() })) });
        }
        if (req.method === "POST") {
          const b = (await readBody(req)) as { level?: unknown; key?: unknown; value?: unknown };
          if ((b.level !== "institutional" && b.level !== "conversational") || typeof b.key !== "string" || typeof b.value !== "string") throw new HttpError(400, "invalid_memory");
          const e = await memory.remember(claims, b.level, b.key, b.value);
          return send(res, 201, { id: e.id, version: e.version });
        }
        if (req.method === "PATCH" && memoryId) {
          const b = (await readBody(req)) as { value?: unknown };
          if (typeof b.value !== "string") throw new HttpError(400, "invalid_memory");
          const e = await memory.correct(claims, memoryId, b.value);
          return send(res, 200, { id: e.id, version: e.version });
        }
        if (req.method === "DELETE") {
          if (memoryId) await memory.forget(claims, memoryId);
          else await memory.forgetMyConversations(claims);
          return send(res, 200, { status: "deleted" });
        }
        throw new HttpError(404, "not_found");
      }

      const body = (await readBody(req)) as { message?: unknown; conversation_id?: unknown; mode?: unknown };
      if (typeof body?.message !== "string" || body.message.trim().length === 0 || body.message.length > 4000) throw new HttpError(400, "invalid_message");
      if (body.conversation_id !== undefined && (typeof body.conversation_id !== "string" || !UUID.test(body.conversation_id))) throw new HttpError(400, "invalid_conversation_id");
      if (body.mode !== undefined && typeof body.mode !== "string") throw new HttpError(400, "invalid_mode");

      const release = limiter.acquire(claims.sub);
      try {
        const out = await runChat(
          { provider: deps.provider, gateway: deps.gateway, audit, approvals, conversations, budgetMs: deps.config.budgetMs, knowledge, context, actions, now: deps.now },
          { claims, token, message: body.message, conversationId: body.conversation_id as string | undefined, mode: body.mode as string | undefined, signal: abort.signal },
        );
        send(res, 200, { conversation_id: out.conversationId, reply: out.reply, drafts: out.drafts, pending_approvals: out.pendingApprovals, mode: out.mode, grounding: out.grounding, sources: out.sources, warnings: out.warnings, alerts: out.alerts });
      } finally {
        release();
      }
    } catch (e) {
      if (res.writableEnded || res.destroyed) return;
      if (e instanceof HttpError) return send(res, e.status === 499 ? 400 : e.status, { error: e.code });
      console.error("[insti-ai] unexpected error:", new PiiMap().redact(String((e as Error)?.message ?? "unknown")).slice(0, 200)); // secrets in upstream messages never reach the logs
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
