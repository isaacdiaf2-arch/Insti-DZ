# Insti AI Brain: status (branch `feat/insti-ai-service`, not merged, nothing deployed)

## Components (src/brain + existing modules)
| Component | File | Status |
|---|---|---|
| Reasoning Engine | `brain/reasoning.ts` | protocol + grounding label + unsourced-number guard (the thinking itself is the provider model) |
| AI Orchestrator | `orchestrator.ts` | mode selection, tool loop (max 5 steps), approvals, audit |
| Knowledge Engine | `brain/knowledge.ts` | 9 curated guidance items, keyword retrieval (ar/fr/en); no tenant data |
| Institutional Context Engine | `brain/context.ts` | reads institutional + conversational memory through the Memory Engine; framed as data |
| Memory Engine (3 levels) | `brain/memory.ts` | per-tenant isolation, role visibility, retention (30d / 365d), correct, delete, erase-my-conversations, PII/secret refusal. Store is in-memory; SQL schema in `migrations/0002_ai_memory.sql` (review only) |
| Tool Registry | `tools.ts` | 11 tools, domain-tagged, `domainCoverage(role)` |
| Permission Engine | `token.ts` + `allowedTools` | agent ∩ role ∩ token scope ∩ mode domains ∩ executor available |
| Approval Engine | `approvals.ts` + `brain/executor.ts` | single-use, owner-bound; execution re-checks role + live state; strict level = typed confirmation + login ≤120s |
| Audit Engine | `audit.ts` | append-only, metadata only |
| Provider Adapter | `providers.ts` | Anthropic + OpenAI-compatible |
| Proactive Intelligence | `brain/monitor.ts` | absence jump, results drop, attendance not recorded; each alert has source, date, confidence, `automaticAction:false` |
| Modes | `brain/modes.ts` | advisor, analyst, administrator, monitor, assistant (role-gated) |

HTTP: `POST /v1/chat` (+`mode`), `GET /v1/capabilities`, `POST /v1/monitor/scan`, `POST /v1/approvals/:id`, `GET|POST /v1/memory`, `PATCH|DELETE /v1/memory/:id`, `DELETE /v1/memory` (erase my conversations).

## Eight tool domains: what is live
student: `get_my_results` | teacher: **none** | academic: `get_schedule`, `get_results_stats`, `get_my_results` | attendance: `get_attendance_stats`, `compare_attendance_periods` | administration: `get_institution_overview`, `draft_announcement` | analytics: stats + comparison | reporting: `build_report` | notification: `draft_notification` (`send_notification` exists but is hidden until a platform write path registers an executor).

## NOT done (needs your decision or a build environment)
1. Student search / teacher data / admin task tools: the platform read gateway has no endpoints for them (new SQL on the real schema + RLS tests needed).
2. Platform write path for `send_notification` (no executor registered => cannot run, by design).
3. UI (phase 5): the Lovable-connected app cannot be built/type-checked here; `GET /v1/capabilities` is the contract the UI should use.
4. Platform proxy routes for approvals/memory/monitor (`/api/ai/*`) and the `routeTree.gen.ts` regeneration.
5. Postgres-backed stores (memory, approvals, audit, conversations) and a retention job; migration 0002 is verified on a throwaway DB only.
6. Schedule conflicts, overdue admin tasks, teacher data gaps are reported by the monitor as `notAvailable`.
7. Full platform `tsc` / vitest / eslint / `vite build` were not run (no installs available).

## Run
`cd insti-ai-service && npm test` (58 pass, 9 opt-in DB tests skipped) · `PGHOST=127.0.0.1 PGPORT=<p> PGUSER=postgres bash tests/migration-check.sh` (50 checks, localhost only).
