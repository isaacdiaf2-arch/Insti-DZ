import { createFileRoute } from "@tanstack/react-router";

const unavailable = () =>
  new Response(JSON.stringify({ error: "ai_unavailable" }), {
    status: 503,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

/** Browser -> platform. The AI service is never exposed to the browser. Any failure => 503 ai_unavailable. */
export const Route = createFileRoute("/api/ai/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { handleAiChat } = await import("@/server/ai/ai-http.server");
          const { buildAiHttpDeps } = await import("@/server/ai/ai-wiring.server");
          return await handleAiChat(request, buildAiHttpDeps());
        } catch {
          return unavailable();
        }
      },
    },
  },
});
