import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/**
 * Reserved platform console entry point.
 * Credentials are verified strictly against environment-configured secrets or salted scrypt digests;
 * no plaintext credential, hardcoded digest, or fallback email exists in source code.
 */
export const openReservedConsole = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z
      .object({
        identifier: z.string().trim().min(1).max(255),
        passcode: z.string().min(1).max(255),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { getServiceDb } = await import("@/server/db/adapter");
    const { applyServerSessionCookie, getClientMeta } = await import("@/lib/auth-session.server");
    const { unlockPlatformVault } = await import("@/server/auth/platform-vault.server");

    const db = await getServiceDb();
    const result = await unlockPlatformVault(db, data, getClientMeta());

    if (!result.ok) {
      return {
        ok: false as const,
        requiresTotp: false as const,
        challengeToken: null,
      };
    }

    if (!result.requiresTotp && result.accessToken) {
      applyServerSessionCookie(result.accessToken);
    }

    return {
      ok: true as const,
      requiresTotp: result.requiresTotp,
      challengeToken: result.challengeToken,
    };
  });
