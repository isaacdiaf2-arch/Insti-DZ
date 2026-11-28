import { createStart, createCsrfMiddleware, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

const errorMiddleware = createMiddleware().server(async ({ next, request }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    const pathname = (() => {
      try {
        return new URL(request.url).pathname;
      } catch {
        return "";
      }
    })();
    if (
      request.headers.get("x-tsr-serverfn") === "true" ||
      pathname.startsWith("/_serverFn") ||
      pathname.startsWith("/api/")
    ) {
      throw error;
    }
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Start installs this automatically when src/start.ts is absent; defining the
// file opts out, so re-add it explicitly to keep server functions protected
// from cross-site requests while respecting reverse-proxy forwarded headers.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
  origin: (origin, ctx) => {
    try {
      const reqUrl = new URL(ctx.request.url);
      if (origin === reqUrl.origin) return true;

      const forwardedHost =
        ctx.request.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase() ||
        ctx.request.headers.get("host")?.split(",")[0]?.trim().toLowerCase();
      if (!forwardedHost) return false;

      const originUrl = new URL(origin);
      if (originUrl.host.toLowerCase() !== forwardedHost) return false;

      const forwardedProto = ctx.request.headers
        .get("x-forwarded-proto")
        ?.split(",")[0]
        ?.trim()
        .toLowerCase();
      if (forwardedProto) {
        return originUrl.protocol === `${forwardedProto}:`;
      }
      return true;
    } catch {
      return false;
    }
  },
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [errorMiddleware, csrfMiddleware],
}));
