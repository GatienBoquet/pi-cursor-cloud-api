import assert from "node:assert/strict";
import test from "node:test";

import { CursorCloudApiError, CursorCloudClient } from "../src/client.ts";
import { createCursorCloudProvider, decodeProviderJobId } from "../src/provider.ts";
import type { CursorAgent, CursorCreateAgentRequest, CursorCreateAgentResponse, CursorRun } from "../src/types.ts";

const finishedRun: CursorRun = {
  id: "run-finished",
  agentId: "placeholder",
  status: "FINISHED",
  createdAt: "2026-08-23T00:00:00.000Z",
  updatedAt: "2026-08-23T00:00:01.000Z",
  result: "done",
};

function startInput() {
  return {
    prompt: "Reply exactly: done",
    promptDigest: "digest",
    cwd: process.cwd(),
    runId: "pi-run",
    stepIndex: 0,
    agent: "cursor-cloud-local",
    options: {
      model: "composer-2.5",
      noRepo: true,
      autoCreatePR: false,
      workOnCurrentBranch: false,
    },
  };
}

class TimeoutAfterAcceptanceClient extends CursorCloudClient {
  requestedAgentId = "";
  recoveryLookups = 0;

  constructor() {
    super({ apiKey: "test", baseUrl: "http://localhost" });
  }

  override async createAgent(input: CursorCreateAgentRequest): Promise<CursorCreateAgentResponse> {
    this.requestedAgentId = input.agentId;
    throw new DOMException("The operation was aborted due to timeout.", "TimeoutError");
  }

  override async getAgent(agentId: string): Promise<CursorAgent> {
    this.recoveryLookups += 1;
    assert.equal(agentId, this.requestedAgentId);
    return {
      id: agentId,
      status: "ACTIVE",
      env: { type: "cloud" },
      url: `https://cursor.com/agents/${agentId}`,
      createdAt: "2026-08-23T00:00:00.000Z",
      updatedAt: "2026-08-23T00:00:01.000Z",
      latestRunId: finishedRun.id,
      repos: [],
      autoCreatePR: false,
      workOnCurrentBranch: false,
    };
  }

  override async getRun(agentId: string, runId: string): Promise<CursorRun> {
    assert.equal(agentId, this.requestedAgentId);
    assert.equal(runId, finishedRun.id);
    return { ...finishedRun, agentId };
  }
}

class RateLimitedClient extends CursorCloudClient {
  recoveryLookups = 0;

  constructor() {
    super({ apiKey: "test", baseUrl: "http://localhost" });
  }

  override async createAgent(_input: CursorCreateAgentRequest): Promise<CursorCreateAgentResponse> {
    throw new CursorCloudApiError("Rate limit exceeded.", {
      status: 429,
      code: "resource_exhausted",
      body: { error: { code: "resource_exhausted" } },
      retryAfter: "60",
    });
  }

  override async getAgent(_agentId: string): Promise<CursorAgent> {
    this.recoveryLookups += 1;
    throw new Error("getAgent must not be called for explicit API failures");
  }
}

class MissingRecoveryClient extends TimeoutAfterAcceptanceClient {
  override async getAgent(_agentId: string): Promise<CursorAgent> {
    this.recoveryLookups += 1;
    throw new CursorCloudApiError("Agent not found.", {
      status: 404,
      code: "not_found",
      body: { error: { code: "not_found" } },
    });
  }
}

test("recovers the deterministic run when create times out after Cursor accepts it", async () => {
  const client = new TimeoutAfterAcceptanceClient();
  const provider = createCursorCloudProvider(client);

  const handle = await provider.start(startInput());
  const identity = decodeProviderJobId(handle.providerJobId);

  assert.equal(handle.state, "completed");
  assert.equal(identity.agentId, client.requestedAgentId);
  assert.equal(identity.runId, finishedRun.id);
  assert.equal(client.recoveryLookups, 1);
});

test("does not recover explicit Cursor API failures other than agent ID conflicts", async () => {
  const client = new RateLimitedClient();
  const provider = createCursorCloudProvider(client);

  await assert.rejects(async () => provider.start(startInput()), (error: unknown) => {
    assert.equal((error as { code?: string }).code, "cursor-resource_exhausted");
    assert.match((error as Error).message, /Retry after 60/);
    return true;
  });
  assert.equal(client.recoveryLookups, 0);
});

test("preserves the original timeout when no deterministic agent can be recovered", async () => {
  const client = new MissingRecoveryClient();
  const provider = createCursorCloudProvider(client);

  await assert.rejects(async () => provider.start(startInput()), (error: unknown) => {
    assert.equal((error as { code?: string }).code, "cursor-provider-error");
    assert.match((error as Error).message, /aborted due to timeout/);
    return true;
  });
  assert.equal(client.recoveryLookups, 1);
});
