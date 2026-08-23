import { z } from "zod";

import {
  cursorAgentSchema,
  cursorApiErrorBodySchema,
  cursorCancelResponseSchema,
  cursorCreateAgentResponseSchema,
  cursorCreateRunResponseSchema,
  cursorListModelsResponseSchema,
  cursorRunSchema,
} from "./schemas.ts";
import type {
  CursorAgent,
  CursorApiErrorBody,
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

type CursorRequestBody = CursorCreateAgentRequest | CursorCreateRunRequest;

interface CursorCloudApiErrorOptions {
  status: number;
  code: string;
  body?: CursorApiErrorBody;
  retryAfter?: string;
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
  readonly body?: CursorApiErrorBody;
  readonly retryAfter?: string;

  constructor(message: string, options: CursorCloudApiErrorOptions) {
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

  private async request<T>(method: "GET" | "POST", path: string, schema: z.ZodType<T>, body?: CursorRequestBody): Promise<T> {
    const headers = new Headers({
      Accept: "application/json",
      Authorization: `Bearer ${this.apiKey}`,
    });
    const request: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    };
    if (body !== undefined) {
      headers.set("Content-Type", "application/json");
      request.body = JSON.stringify(body);
    }

    const response = await fetch(new URL(path, `${this.baseUrl}/`), request);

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
      const parsedBody = cursorApiErrorBodySchema.safeParse(payload);
      const body = parsedBody.success ? parsedBody.data : undefined;
      const code = body?.code ?? body?.error?.code ?? `http_${response.status}`;
      const detail = body?.message ?? body?.error?.message ?? `${method} ${path} failed with HTTP ${response.status}.`;
      const retryAfter = response.headers.get("retry-after") ?? undefined;
      const options: CursorCloudApiErrorOptions = {
        status: response.status,
        code,
        body,
      };
      if (retryAfter) options.retryAfter = retryAfter;
      throw new CursorCloudApiError(detail, options);
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(`Cursor returned a malformed response for ${method} ${path}: ${parsed.error.message}`);
    }
    return parsed.data;
  }

  createAgent(input: CursorCreateAgentRequest): Promise<CursorCreateAgentResponse> {
    return this.request("POST", "/v1/agents", cursorCreateAgentResponseSchema, input);
  }

  getAgent(agentId: string): Promise<CursorAgent> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentId)}`, cursorAgentSchema);
  }

  createRun(agentId: string, input: CursorCreateRunRequest): Promise<CursorCreateRunResponse> {
    return this.request("POST", `/v1/agents/${encodeURIComponent(agentId)}/runs`, cursorCreateRunResponseSchema, input);
  }

  getRun(agentId: string, runId: string): Promise<CursorRun> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}`, cursorRunSchema);
  }

  cancelRun(agentId: string, runId: string): Promise<{ id: string }> {
    return this.request("POST", `/v1/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}/cancel`, cursorCancelResponseSchema);
  }

  listModels(): Promise<CursorListModelsResponse> {
    return this.request("GET", "/v1/models", cursorListModelsResponseSchema);
  }
}
