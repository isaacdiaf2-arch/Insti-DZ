import { createFileRoute } from "@tanstack/react-router";

const unavailable = () =>
  new Response(JSON.stringify({ error: "ai_unavailable" }), {
    status: 503,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

/** Read-only gateway used by the AI service (never by the browser). Authenticated by the short-lived EdDSA token. */
export const Route = createFileRoute("/api/ai/gateway/$tool")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const { handleAiGateway } = await import("@/server/ai/ai-http.server");
          const { buildAiHttpDeps } = await import("@/server/ai/ai-wiring.server");
          return await handleAiGateway(request, String((params as { tool?: string }).tool ?? ""), buildAiHttpDeps());
        } catch {
          return unavailable();
        }
      },
    },
  },
});
