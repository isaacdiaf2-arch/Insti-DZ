# Insti AI service

Standalone, **read-only** assistant for Insti DZ. Zero runtime dependencies (Node >= 22.18, TypeScript type-stripping).
It is a separate process: if it is down, the platform answers 503 `ai_unavailable` and everything else keeps working.

```
Browser -> platform /api/ai/chat --[EdDSA token, <=5 min]--> insti-ai-service --> AI provider (Anthropic | OpenAI-compatible)
                  ^                                                 |
                  +-- /api/ai/gateway/<tool> (platform read gateway)<+      own schema `ai` (conversations, approvals, audit)
```

## What exists in this branch (all new files, nothing existing was modified)
| Area | File |
|---|---|
| Token verification (Ed25519, public key only, max 5 min, aud/iss/role/scope checks) | `src/token.ts` |
| Tools (7, all read-only) + role/scope intersection | `src/tools.ts`, `src/agents.ts` |
| Strict argument validation (unknown keys such as `institution_id` rejected) | `src/validate.ts` |
| Data minimisation (email/phone placeholders, secrets removed) | `src/redact.ts` |
| Orchestrator (tool loop, 25 s budget, abort on disconnect, save only on success) | `src/orchestrator.ts` |
| Providers (Anthropic, OpenAI-compatible) | `src/providers.ts` |
| Read gateway client | `src/gateway.ts` |
| Approval engine (one-time, owner-only, expiring; no sensitive tool exists in v1) | `src/approvals.ts` |
| Audit (append-only interface, metadata only) | `src/audit.ts` |
| Rate limit (60/h, 2 parallel per user) | `src/ratelimit.ts` |
| HTTP server (`/healthz`, `POST /v1/chat`) | `src/server.ts` |
| DB migration, **review only, not applied** | `migrations/0001_ai_schema.sql` |

## Tests
- `npm test`: service tests (21) + platform-side tests (17: config, token, identity, chat/gateway HTTP). Platform tests import `zod` from the root install.
- `PG_ISOLATION=1 PGHOST=127.0.0.1 ... node --test tests/gateway-isolation.node-test.ts`: 9 two-institution / multi-role isolation tests on a throw-away local PostgreSQL (skipped otherwise).
- `npm run test:db`: applies platform migrations 0001-0011 + the AI migration to a **throw-away local** PostgreSQL and checks isolation (32 checks). Refuses non-localhost.
- The migration is deliberately outside `/migrations` (the sole Neon track 0001-0011).
- Test files are named `*.node-test.ts` so the platform's `vitest run` does not pick them up.

## Platform side (new files under `src/server/ai`, `src/routes/api/ai`)
See `PLAN.md` for status, risks and the RLS finding.
