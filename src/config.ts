import { z } from "zod";
import type { ExternalJobOptions } from "pi-subagents/external-job-provider";

import type { CursorCloudRunnerOptions, CursorModelRef } from "./types.ts";

export type NormalizedCursorCloudRunnerOptions = Omit<CursorCloudRunnerOptions, "model"> & {
  model?: CursorModelRef;
};

const trimmedString = z.string().refine(
  (value) => value.length > 0 && value.trim() === value,
  "Must be a non-empty string without leading or trailing whitespace.",
);

const repoSchema = z.object({
  url: trimmedString,
  startingRef: trimmedString.optional(),
  prUrl: trimmedString.optional(),
}).strict();

const modelParameterSchema = z.object({
  id: trimmedString,
  value: trimmedString,
}).strict();

const modelRefSchema = z.object({
  id: trimmedString,
  params: z.array(modelParameterSchema).optional(),
}).strict();

const modelSchema = z.union([
  trimmedString.transform((id) => ({ id })),
  modelRefSchema,
]);

const environmentSchema = z.object({
  type: z.enum(["cloud", "pool", "machine"]),
  name: trimmedString.optional(),
}).strict();

const runnerOptionsSchema = z.object({
  repo: trimmedString.optional(),
  repos: z.array(repoSchema).max(20, "runner.options.repos supports at most 20 repositories.").optional(),
  startingRef: trimmedString.optional(),
  prUrl: trimmedString.optional(),
  model: modelSchema.optional(),
  name: trimmedString.optional(),
  env: environmentSchema.optional(),
  mode: z.enum(["agent", "plan"]).optional(),
  workOnCurrentBranch: z.boolean().optional(),
  autoCreatePR: z.boolean().optional(),
  skipReviewerRequest: z.boolean().optional(),
  allowDirty: z.boolean().optional(),
  allowUnpushed: z.boolean().optional(),
  skipLocalPreflight: z.boolean().optional(),
  noRepo: z.boolean().optional(),
}).strict().superRefine((options, context) => {
  if (options.repo && options.repos) {
    context.addIssue({
      code: "custom",
      message: "runner.options.repo and runner.options.repos are mutually exclusive.",
    });
  }
  if (options.repos && (options.startingRef || options.prUrl)) {
    context.addIssue({
      code: "custom",
      message: "Put startingRef and prUrl inside each runner.options.repos entry.",
    });
  }
  if (options.noRepo && (options.repo || options.repos)) {
    context.addIssue({
      code: "custom",
      message: "runner.options.noRepo cannot be combined with repo or repos.",
    });
  }
  if (options.noRepo && (options.startingRef || options.prUrl)) {
    context.addIssue({
      code: "custom",
      message: "runner.options.noRepo cannot be combined with startingRef or prUrl.",
    });
  }
  if (options.env?.type === "cloud" && options.env.name && (options.repo || options.repos)) {
    context.addIssue({
      code: "custom",
      message: "A named Cursor cloud environment cannot be combined with repo or repos.",
    });
  }
});

export function normalizeRunnerOptions(value: ExternalJobOptions): NormalizedCursorCloudRunnerOptions {
  return runnerOptionsSchema.parse(value);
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
