import type {
  CursorAgentEnvironment,
  CursorAgentMode,
  CursorCloudRunnerOptions,
  CursorModelRef,
  CursorRepoConfig,
} from "./types.ts";

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${field} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() !== value || value.length === 0) {
    throw new Error(`${field} must be a non-empty string without leading or trailing whitespace.`);
  }
  return value;
}

function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new Error(`${field} must be a boolean.`);
  return value;
}

function parseMode(value: unknown): CursorAgentMode | undefined {
  if (value === undefined) return undefined;
  if (value !== "agent" && value !== "plan") throw new Error("runner.options.mode must be 'agent' or 'plan'.");
  return value;
}

function parseEnvironment(value: unknown): CursorAgentEnvironment | undefined {
  if (value === undefined) return undefined;
  const input = record(value, "runner.options.env");
  const type = optionalString(input.type, "runner.options.env.type");
  if (type !== "cloud" && type !== "pool" && type !== "machine") {
    throw new Error("runner.options.env.type must be 'cloud', 'pool', or 'machine'.");
  }
  const name = optionalString(input.name, "runner.options.env.name");
  return { type, ...(name ? { name } : {}) };
}

function parseModel(value: unknown): string | CursorModelRef | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") return optionalString(value, "runner.options.model");

  const input = record(value, "runner.options.model");
  const id = optionalString(input.id, "runner.options.model.id");
  if (!id) throw new Error("runner.options.model.id is required.");
  if (input.params === undefined) return { id };
  if (!Array.isArray(input.params)) throw new Error("runner.options.model.params must be an array.");

  const params = input.params.map((value, index) => {
    const parameter = record(value, `runner.options.model.params[${index}]`);
    const parameterId = optionalString(parameter.id, `runner.options.model.params[${index}].id`);
    const parameterValue = optionalString(parameter.value, `runner.options.model.params[${index}].value`);
    if (!parameterId || !parameterValue) throw new Error(`runner.options.model.params[${index}] requires id and value.`);
    return { id: parameterId, value: parameterValue };
  });
  return { id, params };
}

function parseRepo(value: unknown, field: string): CursorRepoConfig {
  const input = record(value, field);
  const url = optionalString(input.url, `${field}.url`);
  if (!url) throw new Error(`${field}.url is required.`);
  const startingRef = optionalString(input.startingRef, `${field}.startingRef`);
  const prUrl = optionalString(input.prUrl, `${field}.prUrl`);
  return { url, ...(startingRef ? { startingRef } : {}), ...(prUrl ? { prUrl } : {}) };
}

export function normalizeRunnerOptions(value: Record<string, unknown>): CursorCloudRunnerOptions {
  const supported = new Set([
    "repo",
    "repos",
    "startingRef",
    "prUrl",
    "model",
    "name",
    "env",
    "mode",
    "workOnCurrentBranch",
    "autoCreatePR",
    "skipReviewerRequest",
    "allowDirty",
    "allowUnpushed",
    "skipLocalPreflight",
    "noRepo",
  ]);
  const unknown = Object.keys(value).filter((key) => !supported.has(key));
  if (unknown.length > 0) throw new Error(`Unsupported Cursor Cloud runner options: ${unknown.join(", ")}.`);

  const repo = optionalString(value.repo, "runner.options.repo");
  const startingRef = optionalString(value.startingRef, "runner.options.startingRef");
  const prUrl = optionalString(value.prUrl, "runner.options.prUrl");
  const name = optionalString(value.name, "runner.options.name");
  const repos = value.repos === undefined
    ? undefined
    : Array.isArray(value.repos)
      ? value.repos.map((item, index) => parseRepo(item, `runner.options.repos[${index}]`))
      : (() => { throw new Error("runner.options.repos must be an array."); })();

  if (repo && repos) throw new Error("runner.options.repo and runner.options.repos are mutually exclusive.");
  if (repos && repos.length > 20) throw new Error("runner.options.repos supports at most 20 repositories.");
  if (repos && (startingRef || prUrl)) {
    throw new Error("Put startingRef and prUrl inside each runner.options.repos entry.");
  }

  const noRepo = optionalBoolean(value.noRepo, "runner.options.noRepo");
  if (noRepo && (repo || repos)) throw new Error("runner.options.noRepo cannot be combined with repo or repos.");
  if (noRepo && (startingRef || prUrl)) throw new Error("runner.options.noRepo cannot be combined with startingRef or prUrl.");

  const env = parseEnvironment(value.env);
  if (env?.type === "cloud" && env.name && (repo || repos)) {
    throw new Error("A named Cursor cloud environment cannot be combined with repo or repos.");
  }

  const model = parseModel(value.model);
  const mode = parseMode(value.mode);

  return {
    ...(repo ? { repo } : {}),
    ...(repos ? { repos } : {}),
    ...(startingRef ? { startingRef } : {}),
    ...(prUrl ? { prUrl } : {}),
    ...(model ? { model } : {}),
    ...(name ? { name } : {}),
    ...(env ? { env } : {}),
    ...(mode ? { mode } : {}),
    ...(optionalBoolean(value.workOnCurrentBranch, "runner.options.workOnCurrentBranch") !== undefined
      ? { workOnCurrentBranch: value.workOnCurrentBranch as boolean }
      : {}),
    ...(optionalBoolean(value.autoCreatePR, "runner.options.autoCreatePR") !== undefined
      ? { autoCreatePR: value.autoCreatePR as boolean }
      : {}),
    ...(optionalBoolean(value.skipReviewerRequest, "runner.options.skipReviewerRequest") !== undefined
      ? { skipReviewerRequest: value.skipReviewerRequest as boolean }
      : {}),
    ...(optionalBoolean(value.allowDirty, "runner.options.allowDirty") !== undefined
      ? { allowDirty: value.allowDirty as boolean }
      : {}),
    ...(optionalBoolean(value.allowUnpushed, "runner.options.allowUnpushed") !== undefined
      ? { allowUnpushed: value.allowUnpushed as boolean }
      : {}),
    ...(optionalBoolean(value.skipLocalPreflight, "runner.options.skipLocalPreflight") !== undefined
      ? { skipLocalPreflight: value.skipLocalPreflight as boolean }
      : {}),
    ...(noRepo !== undefined ? { noRepo } : {}),
  };
}

export function modelRef(model: string | CursorModelRef | undefined): CursorModelRef | undefined {
  if (!model) return undefined;
  return typeof model === "string" ? { id: model } : model;
}

export function statusCacheMs(): number {
  const raw = process.env.CURSOR_CLOUD_STATUS_CACHE_MS;
  if (!raw) return 3_000;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1_000 || parsed > 30_000) {
    throw new Error("CURSOR_CLOUD_STATUS_CACHE_MS must be an integer between 1000 and 30000.");
  }
  return parsed;
}
