export type Role = "institution_admin" | "teacher" | "student";
export const ROLES: readonly Role[] = ["institution_admin", "teacher", "student"];

/** Verified claims of the short-lived authorization token issued by the platform. */
export type Claims = {
  iss: string;
  aud: string;
  sub: string; // user id (uuid)
  inst: string; // institution id (uuid) - always from the token, never from agent input
  role: Role;
  sid: string; // platform session id
  scopes: string[]; // e.g. ["tool:get_schedule"]
  iat: number;
  exp: number;
};

export type ToolCall = { id: string; name: string; input: Record<string, unknown> };

export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export type ToolSchema = { name: string; description: string; inputSchema: Record<string, unknown> };

export type ProviderRequest = {
  system: string;
  messages: ChatMessage[];
  tools: ToolSchema[];
  signal: AbortSignal;
};

export type ProviderResponse = { text: string; toolCalls: ToolCall[] };

export interface Provider {
  complete(req: ProviderRequest): Promise<ProviderResponse>;
}

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message?: string) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}
