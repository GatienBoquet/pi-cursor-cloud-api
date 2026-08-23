import { createHash } from "node:crypto";

import {
  ExternalJobProviderError,
  type ExternalJobHandle,
  type ExternalJobProvider,
  type ExternalJobResult,
  type ExternalJobState,
} from "pi-subagents/external-job-provider";
import { z } from "zod";

import { CursorCloudApiError, CursorCloudClient } from "./client.ts";
import { normalizeRunnerOptions, statusCacheMs } from "./config.ts";
import { resolveRepositories } from "./repository.ts";
import type {
  CursorApiErrorBody,
  CursorCreateAgentRequest,
  CursorCreateRunRequest,
  CursorModelListItem,
  CursorRun,
  CursorRunStatus,
} from "./types.ts";

const PROVIDER_NAME = "cursor-cloud-api";
const PROVIDER_JOB_PREFIX = "cursor-v1.";

interface ProviderJobIdentity {
  agentId: string;
  runId: string;
}

const providerJobIdentitySchema = z.object({
  v: z.literal(1),
  agentId: z.string().min(1),
  runId: z.string().min(1),
}).strict();

interface CachedRun {
  run: CursorRun;
  checkedAt: number;
}

interface ProviderErrorOptions {
  code: string;
  cause: unknown;
  blockingJobId?: string;
}

export interface CursorCloudExternalJobProvider extends ExternalJobProvider {
  cancel(providerJobId: string): Promise<ExternalJobHandle>;
  listModels(): Promise<CursorModelListItem[]>;
}

function deterministicAgentId(parts: string[]): string {
  const bytes = createHash("sha256").update(parts.join("\0"), "utf8").digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `bc-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function encodeProviderJobId(identity: ProviderJobIdentity): string {
  const encoded = Buffer.from(JSON.stringify({ v: 1, ...identity }), "utf8").toString("base64url");
  return `${PROVIDER_JOB_PREFIX}${encoded}`;
}

export function decodeProviderJobId(providerJobId: string): ProviderJobIdentity {
  if (!providerJobId.startsWith(PROVIDER_JOB_PREFIX)) {
    throw new ExternalJobProviderError("Malformed Cursor Cloud provider job ID.", { code: "invalid-provider-job-id" });
  }
  try {
    const decoded = providerJobIdentitySchema.parse(
      JSON.parse(Buffer.from(providerJobId.slice(PROVIDER_JOB_PREFIX.length), "base64url").toString("utf8")),
    );
    return { agentId: decoded.agentId, runId: decoded.runId };
  } catch (error) {
    throw new ExternalJobProviderError("Malformed Cursor Cloud provider job ID.", {
      code: "invalid-provider-job-id",
      cause: error,
    });
  }
}

function webUrl(agentId: string): string {
  return `https://cursor.com/agents/${encodeURIComponent(agentId)}`;
}

function externalState(status: CursorRunStatus): ExternalJobState {
  switch (status) {
    case "CREATING": return "queued";
    case "RUNNING": return "running";
    case "FINISHED": return "completed";
    case "CANCELLED": return "stopped";
    case "ERROR":
    case "EXPIRED":
      return "failed";
    default:
      throw new Error(`Cursor returned unsupported run status '${String(status)}'.`);
  }
}

function handleFromRun(run: CursorRun): ExternalJobHandle {
  const providerJobId = encodeProviderJobId({ agentId: run.agentId, runId: run.id });
  const state = externalState(run.status);
  const failed = run.status === "ERROR" || run.status === "EXPIRED";
  const handle: ExternalJobHandle = {
    providerJobId,
    state,
    handleUrl: webUrl(run.agentId),
    conversationUrl: webUrl(run.agentId),
  };
  if (failed) {
    handle.failureCode = `cursor-run-${run.status.toLowerCase()}`;
    handle.failureMessage = run.result?.slice(0, 4_096) || `Cursor run ended with ${run.status}.`;
  }
  return handle;
}

function formatResult(run: CursorRun): string {
  const lines = [run.result || "Cursor Cloud Agent completed without a final text response."];
  const branches = run.git?.branches ?? [];
  if (branches.length > 0) {
    lines.push("", "Git outputs:");
    for (const branch of branches) {
      const ref = branch.branch ? `${branch.repoUrl}#${branch.branch}` : branch.repoUrl;
      lines.push(`- ${ref}${branch.prUrl ? ` - ${branch.prUrl}` : ""}`);
    }
  }
  if (run.durationMs !== undefined) lines.push("", `Duration: ${run.durationMs} ms`);
  return lines.join("\n").slice(0, 1024 * 1024);
}

function blockingJobId(body: CursorApiErrorBody | undefined): string | undefined {
  return body?.activeRunId
    ?? body?.blockingJobId
    ?? body?.error?.activeRunId
    ?? body?.error?.blockingJobId
    ?? body?.error?.details?.activeRunId
    ?? body?.error?.details?.blockingJobId;
}

function providerError(cause: unknown, operation: string): ExternalJobProviderError {
  if (cause instanceof ExternalJobProviderError) return cause;
  if (cause instanceof CursorCloudApiError) {
    const safeCode = cause.code.toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").slice(0, 100) || `http-${cause.status}`;
    const blocker = cause.code === "agent_busy" ? blockingJobId(cause.body) : undefined;
    const retry = cause.retryAfter ? ` Retry after ${cause.retryAfter}.` : "";
    const options: ProviderErrorOptions = {
      code: `cursor-${safeCode}`,
      cause,
    };
    if (blocker) options.blockingJobId = blocker;
    return new ExternalJobProviderError(`${operation} failed: ${cause.message}${retry}`.slice(0, 4_096), options);
  }
  return new ExternalJobProviderError(`${operation} failed: ${cause instanceof Error ? cause.message : String(cause)}`.slice(0, 4_096), {
    code: "cursor-provider-error",
    cause,
  });
}

export function createCursorCloudProvider(clientOverride?: CursorCloudClient): CursorCloudExternalJobProvider {
  let client = clientOverride;
  const cache = new Map<string, CachedRun>();
  const cacheDuration = statusCacheMs();
  const getClient = () => client ??= new CursorCloudClient();

  const cacheRun = (run: CursorRun): ExternalJobHandle => {
    const handle = handleFromRun(run);
    cache.set(handle.providerJobId, { run, checkedAt: Date.now() });
    return handle;
  };

  const loadRun = async (providerJobId: string, force = false): Promise<CursorRun> => {
    const cached = cache.get(providerJobId);
    if (!force && cached && Date.now() - cached.checkedAt < cacheDuration) return cached.run;
    const identity = decodeProviderJobId(providerJobId);
    const run = await getClient().getRun(identity.agentId, identity.runId);
    cache.set(providerJobId, { run, checkedAt: Date.now() });
    return run;
  };

  const recoverCreatedRun = async (agentId: string): Promise<ExternalJobHandle> => {
    const agent = await getClient().getAgent(agentId);
    if (!agent.latestRunId) {
      throw new ExternalJobProviderError("The deterministic Cursor agent exists but has no recoverable run.", {
        code: "cursor-idempotency-recovery-failed",
      });
    }
    return cacheRun(await getClient().getRun(agent.id, agent.latestRunId));
  };

  return {
    name: PROVIDER_NAME,

    async start(input) {
      try {
        const options = normalizeRunnerOptions(input.options);
        const repos = await resolveRepositories(input.cwd, options);
        const agentId = deterministicAgentId([PROVIDER_NAME, input.promptDigest, input.runId, String(input.stepIndex)]);
        const request: CursorCreateAgentRequest = {
          prompt: { text: input.prompt },
          agentId,
          workOnCurrentBranch: options.workOnCurrentBranch ?? false,
          autoCreatePR: options.autoCreatePR ?? true,
          skipReviewerRequest: options.skipReviewerRequest ?? false,
        };
        if (options.model) request.model = options.model;
        if (options.name) request.name = options.name;
        if (options.env) request.env = options.env;
        if (repos !== undefined) request.repos = repos;
        if (options.mode) request.mode = options.mode;

        try {
          const response = await getClient().createAgent(request);
          if (!response.agent?.id || !response.agent.url || !response.run?.id || !response.run.agentId || !response.run.status) {
            throw new Error("Cursor returned a malformed create-agent response.");
          }
          return cacheRun(response.run);
        } catch (error) {
          const conflict = error instanceof CursorCloudApiError
            && error.status === 409
            && error.code === "agent_id_conflict";
          if (!conflict && error instanceof CursorCloudApiError) throw error;
          try {
            return await recoverCreatedRun(agentId);
          } catch (recoveryError) {
            if (conflict) throw recoveryError;
            throw error;
          }
        }
      } catch (error) {
        throw providerError(error, "Cursor Cloud dispatch");
      }
    },

    async followUp(input) {
      try {
        const options = normalizeRunnerOptions(input.options);
        const parent = decodeProviderJobId(input.parentProviderJobId);
        const request: CursorCreateRunRequest = { prompt: { text: input.prompt } };
        if (options.mode) request.mode = options.mode;
        const response = await getClient().createRun(parent.agentId, request);
        if (!response.run?.id || !response.run.agentId || !response.run.status) {
          throw new Error("Cursor returned a malformed create-run response.");
        }
        return cacheRun(response.run);
      } catch (error) {
        throw providerError(error, "Cursor Cloud follow-up");
      }
    },

    async status(providerJobId) {
      try {
        return handleFromRun(await loadRun(providerJobId));
      } catch (error) {
        throw providerError(error, "Cursor Cloud status");
      }
    },

    async result(providerJobId): Promise<ExternalJobResult> {
      try {
        const run = await loadRun(providerJobId, true);
        const handle = handleFromRun(run);
        const result: ExternalJobResult = { ...handle };
        if (handle.state === "completed") result.output = formatResult(run);
        return result;
      } catch (error) {
        throw providerError(error, "Cursor Cloud result retrieval");
      }
    },

    async reattach(providerJobId) {
      try {
        return handleFromRun(await loadRun(providerJobId, true));
      } catch (error) {
        throw providerError(error, "Cursor Cloud reattach");
      }
    },

    async cancel(providerJobId) {
      try {
        const identity = decodeProviderJobId(providerJobId);
        await getClient().cancelRun(identity.agentId, identity.runId);
        cache.delete(providerJobId);
        return {
          providerJobId,
          state: "stopped",
          handleUrl: webUrl(identity.agentId),
          conversationUrl: webUrl(identity.agentId),
        };
      } catch (error) {
        throw providerError(error, "Cursor Cloud cancellation");
      }
    },

    async listModels() {
      try {
        const response = await getClient().listModels();
        return response.items;
      } catch (error) {
        throw providerError(error, "Cursor Cloud model discovery");
      }
    },
  };
}
