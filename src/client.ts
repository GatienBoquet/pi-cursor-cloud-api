import type {
  CursorAgent,
  CursorCreateAgentRequest,
  CursorCreateAgentResponse,
  CursorCreateRunRequest,
  CursorCreateRunResponse,
  CursorListModelsResponse,
  CursorRun,
} from "./types.ts";

const DEFAULT_BASE_URL = "https://api.cursor.com";
const DEFAULT_TIMEOUT_MS = 30_000;

export interface CursorCloudClientOptions {
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
}
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function nestedString(body: unknown, key: string): string | undefined {
  const root = asRecord(body);
  if (!root) return undefined;
  if (typeof root[key] === "string") return root[key];
  const error = asRecord(root.error);
  if (error && typeof error[key] === "string") return error[key];
  return undefined;
}

function normalizedBaseUrl(raw: string): string {
  const value = raw.replace(/\/+$/, "");
  const url = new URL(value);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error("Cursor Cloud API base URL must use HTTPS, except for an explicit localhost development endpoint.");
  }
  return value;
}

export class CursorCloudApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;
  readonly retryAfter?: string;

  constructor(message: string, options: { status: number; code: string; body: unknown; retryAfter?: string }) {
    super(message);
    this.name = "CursorCloudApiError";
    this.status = options.status;
    this.code = options.code;
    this.body = options.body;
    this.retryAfter = options.retryAfter;
  }
}

export class CursorCloudClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: CursorCloudClientOptions = {}) {
    const apiKey = options.apiKey ?? process.env.CURSOR_API_KEY ?? process.env.CURSOR_CLOUD_API_KEY;
    if (!apiKey || apiKey.trim() !== apiKey) {
      throw new Error("Set CURSOR_API_KEY to a Cursor user or service-account API key.");
    }
    this.apiKey = apiKey;
    this.baseUrl = normalizedBaseUrl(options.baseUrl ?? process.env.CURSOR_CLOUD_API_BASE_URL ?? DEFAULT_BASE_URL);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1_000 || this.timeoutMs > 120_000) {
      throw new Error("Cursor Cloud API timeout must be an integer between 1000 and 120000 milliseconds.");
    }
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const response = await fetch(new URL(path, `${this.baseUrl}/`), {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${this.apiKey}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const text = await response.text();
    let payload: unknown;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }

    if (!response.ok) {
      const code = nestedString(payload, "code") ?? `http_${response.status}`;
      const detail = nestedString(payload, "message") ?? `${method} ${path} failed with HTTP ${response.status}.`;
      const retryAfter = response.headers.get("retry-after") ?? undefined;
      throw new CursorCloudApiError(detail, {
        status: response.status,
        code,
        body: payload,
        ...(retryAfter ? { retryAfter } : {}),
      });
    }

    return payload as T;
  }

  createAgent(input: CursorCreateAgentRequest): Promise<CursorCreateAgentResponse> {
    return this.request("POST", "/v1/agents", input);
  }

  getAgent(agentId: string): Promise<CursorAgent> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentId)}`);
  }

  createRun(agentId: string, input: CursorCreateRunRequest): Promise<CursorCreateRunResponse> {
    return this.request("POST", `/v1/agents/${encodeURIComponent(agentId)}/runs`, input);
  }

  getRun(agentId: string, runId: string): Promise<CursorRun> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}`);
  }

  cancelRun(agentId: string, runId: string): Promise<{ id: string }> {
    return this.request("POST", `/v1/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}/cancel`);
  }

  listModels(): Promise<CursorListModelsResponse> {
    return this.request("GET", "/v1/models");
  }
}
