import { z } from "zod";

import type {
  CursorAgent,
  CursorAgentEnvironment,
  CursorApiErrorBody,
  CursorApiErrorDetails,
  CursorApiErrorEnvelope,
  CursorCreateAgentResponse,
  CursorCreateRunResponse,
  CursorListModelsResponse,
  CursorModelListItem,
  CursorRepoConfig,
  CursorRun,
  CursorRunGit,
  CursorRunGitBranch,
} from "./types.ts";

const cursorRepoSchema: z.ZodType<CursorRepoConfig> = z.object({
  url: z.string(),
  startingRef: z.string().optional(),
  prUrl: z.string().optional(),
});

const cursorEnvironmentSchema: z.ZodType<CursorAgentEnvironment> = z.object({
  type: z.enum(["cloud", "pool", "machine"]),
  name: z.string().optional(),
});

const cursorRunBranchSchema: z.ZodType<CursorRunGitBranch> = z.object({
  repoUrl: z.string(),
  branch: z.string().optional(),
  prUrl: z.string().optional(),
});

const cursorRunGitSchema: z.ZodType<CursorRunGit> = z.object({
  branches: z.array(cursorRunBranchSchema),
});

export const cursorAgentSchema: z.ZodType<CursorAgent> = z.object({
  id: z.string().min(1),
  status: z.enum(["ACTIVE", "ARCHIVED"]),
  env: cursorEnvironmentSchema,
  url: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  name: z.string().optional(),
  latestRunId: z.string().optional(),
  repos: z.array(cursorRepoSchema).optional(),
  workOnCurrentBranch: z.boolean().optional(),
  autoCreatePR: z.boolean().optional(),
  skipReviewerRequest: z.boolean().optional(),
});

export const cursorRunSchema: z.ZodType<CursorRun> = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  status: z.enum(["CREATING", "RUNNING", "FINISHED", "ERROR", "CANCELLED", "EXPIRED"]),
  createdAt: z.string(),
  updatedAt: z.string(),
  durationMs: z.number().optional(),
  result: z.string().optional(),
  git: cursorRunGitSchema.optional(),
});

export const cursorCreateAgentResponseSchema: z.ZodType<CursorCreateAgentResponse> = z.object({
  agent: cursorAgentSchema,
  run: cursorRunSchema,
});

export const cursorCreateRunResponseSchema: z.ZodType<CursorCreateRunResponse> = z.object({
  run: cursorRunSchema,
});

const cursorModelSchema: z.ZodType<CursorModelListItem> = z.object({
  id: z.string(),
  displayName: z.string(),
  description: z.string().optional(),
  aliases: z.array(z.string()).optional(),
  parameters: z.array(z.unknown()).optional(),
  variants: z.array(z.unknown()).optional(),
});

export const cursorListModelsResponseSchema: z.ZodType<CursorListModelsResponse> = z.object({
  items: z.array(cursorModelSchema),
});

export const cursorCancelResponseSchema = z.object({ id: z.string().min(1) });

const cursorApiErrorDetailsSchema: z.ZodType<CursorApiErrorDetails> = z.object({
  activeRunId: z.string().min(1).optional(),
  blockingJobId: z.string().min(1).optional(),
});

const cursorApiErrorEnvelopeSchema: z.ZodType<CursorApiErrorEnvelope> = z.object({
  code: z.string().optional(),
  message: z.string().optional(),
  activeRunId: z.string().min(1).optional(),
  blockingJobId: z.string().min(1).optional(),
  details: cursorApiErrorDetailsSchema.optional(),
});

export const cursorApiErrorBodySchema: z.ZodType<CursorApiErrorBody> = z.object({
  code: z.string().optional(),
  message: z.string().optional(),
  activeRunId: z.string().min(1).optional(),
  blockingJobId: z.string().min(1).optional(),
  error: cursorApiErrorEnvelopeSchema.optional(),
});
