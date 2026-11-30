import { deleteCookie, getRequest, setCookie } from "@tanstack/react-start/server";
import { SESSION_COOKIE_NAME, SESSION_TTL_SECONDS } from "@/lib/auth.shared";

export function isHttpsRequest(req?: Request): boolean {
  try {
    const request = req ?? getRequest();
    const forwardedProto = request?.headers
      ?.get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim()
      ?.toLowerCase();
    if (forwardedProto === "https") return true;
    if (forwardedProto === "http") return false;
    const origin = request?.headers?.get("origin")?.toLowerCase();
    if (origin?.startsWith("https://")) return true;
    if (origin?.startsWith("http://")) return false;
    const referer = request?.headers?.get("referer")?.toLowerCase();
    if (referer?.startsWith("https://")) return true;
    if (referer?.startsWith("http://")) return false;
    const reqUrl = request?.url?.toLowerCase();
    if (reqUrl?.startsWith("https://")) return true;
    if (reqUrl?.startsWith("http://")) return false;
  } catch {
    // Non-HTTP unit test execution context
  }
  return process.env.NODE_ENV === "production";
}

export function getSessionCookieOptions(req?: Request) {
  const isHttps = isHttpsRequest(req);
  if (isHttps) {
    return {
      httpOnly: true,
      sameSite: "none" as const,
      secure: true,
      partitioned: true,
      path: "/",
    };
  }
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: false,
    path: "/",
  };
}

export function applyServerSessionCookie(token: string) {
  try {
    setCookie(SESSION_COOKIE_NAME, token, {
      ...getSessionCookieOptions(),
      maxAge: SESSION_TTL_SECONDS,
    });
  } catch {
    // Non-HTTP unit test execution context
  }
}

export function clearServerSessionCookie() {
  try {
    const opts = getSessionCookieOptions();
    setCookie(SESSION_COOKIE_NAME, "", {
      ...opts,
      maxAge: 0,
    });
    deleteCookie(SESSION_COOKIE_NAME, opts);
  } catch {
    // Non-HTTP unit test execution context
  }
}

export function getClientMeta() {
  try {
    const req = getRequest();
    return {
      userAgent: req?.headers?.get("user-agent")?.slice(0, 255) ?? null,
      ipAddress:
        req?.headers?.get("x-forwarded-for")?.split(",")[0]?.trim()?.slice(0, 64) ??
        req?.headers?.get("cf-connecting-ip")?.slice(0, 64) ??
        null,
    };
  } catch {
    return {};
  }
}
