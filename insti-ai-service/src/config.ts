import { readFileSync } from "node:fs";

export type Config = {
  port: number;
  host: string;
  publicKeyPem: string;
  issuer: string;
  audience: string;
  platformBaseUrl: string;
  provider: { kind: "anthropic"; apiKey: string; model: string } | { kind: "openai-compatible"; baseUrl: string; model: string; apiKey?: string };
  ratePerHour: number;
  budgetMs: number;
};

const need = (env: NodeJS.ProcessEnv, k: string): string => {
  const v = env[k]?.trim();
  if (!v) throw new Error(`Missing required environment variable ${k}`);
  return v;
};
const int = (env: NodeJS.ProcessEnv, k: string, d: number) => {
  const raw = env[k];
  if (raw === undefined || raw === "") return d;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${k} must be a positive integer`);
  return n;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const keyFile = env.AI_PUBLIC_KEY_FILE;
  const publicKeyPem = keyFile ? readFileSync(keyFile, "utf8") : need(env, "AI_PUBLIC_KEY_PEM").replace(/\\n/g, "\n");
  const kind = need(env, "AI_PROVIDER");
  let provider: Config["provider"];
  if (kind === "anthropic") provider = { kind, apiKey: need(env, "ANTHROPIC_API_KEY"), model: need(env, "AI_MODEL") };
  else if (kind === "openai-compatible") provider = { kind, baseUrl: need(env, "OPENAI_BASE_URL"), model: need(env, "AI_MODEL"), apiKey: env.OPENAI_API_KEY || undefined };
  else throw new Error("AI_PROVIDER must be 'anthropic' or 'openai-compatible'");

  return {
    port: int(env, "PORT", 8787),
    host: env.HOST || "127.0.0.1", // loopback by default: the browser must never reach this service
    publicKeyPem,
    issuer: env.AI_TOKEN_ISSUER || "insti-dz",
    audience: env.AI_TOKEN_AUDIENCE || "insti-ai",
    platformBaseUrl: need(env, "PLATFORM_BASE_URL"),
    provider,
    ratePerHour: int(env, "AI_RATE_PER_HOUR", 60),
    budgetMs: Math.min(int(env, "AI_BUDGET_MS", 25_000), 28_000),
  };
}
