import { HttpError } from "./types.ts";

export interface Gateway {
  call(tool: string, args: Record<string, unknown>, token: string, signal: AbortSignal): Promise<unknown>;
}

/**
 * Reads platform data ONLY through the platform's read gateway. The platform re-validates the
 * token, session, role and institution server-side and applies RLS; the service never touches
 * public.* tables itself.
 */
export class HttpGateway implements Gateway {
  private baseUrl: string;
  private fetchFn: typeof fetch;
  constructor(baseUrl: string, fetchFn: typeof fetch = fetch) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.fetchFn = fetchFn;
  }

  async call(tool: string, args: Record<string, unknown>, token: string, signal: AbortSignal): Promise<unknown> {
    if (!/^[a-z_]{3,48}$/.test(tool)) throw new HttpError(400, "invalid_tool");
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/api/ai/gateway/${tool}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify(args),
        signal,
        redirect: "error",
      });
    } catch (e) {
      if (signal.aborted) throw e;
      throw new HttpError(502, "gateway_unreachable");
    }
    if (res.status === 401 || res.status === 403) throw new HttpError(403, "gateway_denied");
    if (res.status === 404) throw new HttpError(404, "not_found"); // missing OR outside the user's scope: deliberately the same answer
    if (res.status === 400) throw new HttpError(400, "invalid_arguments");
    if (!res.ok) throw new HttpError(502, `gateway_error_${res.status}`);
    return res.json();
  }
}
