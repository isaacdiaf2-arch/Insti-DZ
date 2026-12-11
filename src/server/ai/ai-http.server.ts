/**
 * HTTP logic for /api/ai/chat and /api/ai/gateway/:tool. Routes are thin wrappers; every dependency is injected
 * so the logic is unit-testable without the database or the framework.
 * Rule: nothing internal (stack traces, SQL, hostnames, upstream bodies) is ever returned to the caller.
 */
import { SESSION_COOKIE_NAME } from "../../lib/auth.shared.ts";
import { getAiConfig, type AiConfig } from "./ai-config.server.ts";
import { MAX_GATEWAY_BODY_BYTES, isGatewayTool, runGatewayTool, type Exec } from "./ai-gateway.server.ts";
import { loadAuthoritativeIdentity, type IdentityRepo } from "./ai-identity.server.ts";
import { AiHttpError, issueAiToken, verifyAiToken, type AiIdentity } from "./ai-token.server.ts";

export type SortRoleRows = <T extends { role?: string | null }>(rows: T[] | null | undefined) => T[];
export type UserScope = { repo: IdentityRepo; exec: Exec };
export type HttpDeps = {
  getConfig?: () => AiConfig | null;
  /** Verifies the platform session token (signature/expiry only) and returns its user and session ids. */
  verifySession: (token: string) => { userId: string; sessionId: string | null } | null;
  /** Runs `fn` inside one transaction bound to `userId` via withRlsDbClient (RLS identity set). */
  withUser: <T>(userId: string, fn: (scope: UserScope) => Promise<T>) => Promise<T>;
  sortRoleRows: SortRoleRows;
  fetchFn?: typeof fetch;
  now?: () => number;
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const unavailable = () => json(503, { error: "ai_unavailable" });

export function readCookie(header: string | null, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  const text = await request.text();
  if (Buffer.byteLength(text) > maxBytes) throw new AiHttpError(413, "payload_too_large");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new AiHttpError(400, "invalid_json");
  }
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // non-browser caller; the session cookie is still required
  try {
    const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host).split(",")[0]!.trim();
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/* ------------------------------ /api/ai/chat ------------------------------ */
export async function handleAiChat(request: Request, deps: HttpDeps): Promise<Response> {
  const cfg = (deps.getConfig ?? getAiConfig)();
  if (!cfg) return unavailable(); // default state: feature off
  try {
    if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
    if (!String(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json(415, { error: "unsupported_media_type" });
    if (!sameOrigin(request)) return json(403, { error: "forbidden_origin" });

    const sessionToken = readCookie(request.headers.get("cookie"), SESSION_COOKIE_NAME);
    const session = sessionToken ? deps.verifySession(sessionToken) : null;
    if (!session?.userId || !session.sessionId) return json(401, { error: "unauthorized" });

    const body = (await readJson(request, 16 * 1024)) as { message?: unknown; conversation_id?: unknown };
    if (typeof body?.message !== "string" || !body.message.trim() || body.message.length > 4000) return json(400, { error: "invalid_message" });
    if (body.conversation_id !== undefined && (typeof body.conversation_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.conversation_id))) return json(400, { error: "invalid_conversation_id" });

    // Identity is re-read from the database (session, role, institution): the cookie alone is not trusted.
    const identity: AiIdentity = await deps.withUser(session.userId, ({ repo }) => loadAuthoritativeIdentity(repo, session.userId, session.sessionId!, deps.sortRoleRows));
    const token = issueAiToken(identity, cfg, deps.now?.());

    const abort = AbortSignal.any([request.signal, AbortSignal.timeout(cfg.requestTimeoutMs)]);
    let res: Response;
    try {
      res = await (deps.fetchFn ?? fetch)(`${cfg.serviceUrl}/v1/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: body.message, conversation_id: body.conversation_id }),
        signal: abort,
        redirect: "error",
      });
    } catch {
      return unavailable();
    }
    if (res.status === 429) return json(429, { error: "rate_limited" });
    if (res.status === 400 || res.status === 413) return json(400, { error: "invalid_request" });
    if (!res.ok) return unavailable(); // 401/403 here means key mismatch: never exposed
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || typeof data.reply !== "string") return unavailable();
    return json(200, { conversation_id: data.conversation_id, reply: data.reply, drafts: Array.isArray(data.drafts) ? data.drafts : [], pending_approvals: Array.isArray(data.pending_approvals) ? data.pending_approvals : [] });
  } catch (e) {
    if (e instanceof AiHttpError && e.status < 500) return json(e.status, { error: e.status === 401 ? "unauthorized" : e.code });
    return unavailable();
  }
}

/* ------------------------- /api/ai/gateway/:tool ------------------------- */
export async function handleAiGateway(request: Request, toolName: string, deps: HttpDeps): Promise<Response> {
  const cfg = (deps.getConfig ?? getAiConfig)();
  if (!cfg) return unavailable();
  try {
    if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
    if (!isGatewayTool(toolName)) return json(404, { error: "unknown_tool" });

    const m = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "");
    if (!m) return json(401, { error: "unauthorized" });
    const claims = verifyAiToken(m[1]!, cfg, deps.now?.());
    if (!claims.scopes.includes(`tool:${toolName}`)) return json(403, { error: "scope_missing" });

    const input = await readJson(request, MAX_GATEWAY_BODY_BYTES);

    const data = await deps.withUser(claims.sub, async ({ repo, exec }) => {
      const identity = await loadAuthoritativeIdentity(repo, claims.sub, claims.sid, deps.sortRoleRows);
      // The token must agree with the database; any difference means stale or forged claims.
      if (identity.institutionId !== claims.inst || identity.role !== claims.role) throw new AiHttpError(403, "identity_mismatch");
      return runGatewayTool(toolName, identity, input, exec);
    });
    return json(200, { tool: toolName, data });
  } catch (e) {
    if (e instanceof AiHttpError) return e.status >= 500 ? unavailable() : json(e.status, { error: e.status === 401 ? "unauthorized" : e.code });
    return unavailable(); // never leak SQL / driver errors
  }
}
