export type CursorAgentMode = "agent" | "plan";
export type CursorEnvironmentType = "cloud" | "pool" | "machine";
export type CursorRunStatus = "CREATING" | "RUNNING" | "FINISHED" | "ERROR" | "CANCELLED" | "EXPIRED";

export interface CursorModelParameter {
  id: string;
  value: string;
}
export interface CursorModelRef {
  id: string;
  params?: CursorModelParameter[];
}

export interface CursorModelListItem {
  id: string;
  displayName: string;
  description?: string;
  aliases?: string[];
  parameters?: unknown[];
  variants?: unknown[];
}

export interface CursorListModelsResponse {
  items: CursorModelListItem[];
}

export interface CursorApiErrorDetails {
  activeRunId?: string;
  blockingJobId?: string;
}

export interface CursorApiErrorEnvelope extends CursorApiErrorDetails {
  code?: string;
  message?: string;
  details?: CursorApiErrorDetails;
}

export interface CursorApiErrorBody extends CursorApiErrorDetails {
  code?: string;
  message?: string;
  error?: CursorApiErrorEnvelope;
}

export interface CursorRepoConfig {
  url: string;
  startingRef?: string;
  prUrl?: string;
}

export interface CursorAgentEnvironment {
  type: CursorEnvironmentType;
  name?: string;
}

export interface CursorRunGitBranch {
  repoUrl: string;
  branch?: string;
  prUrl?: string;
}

export interface CursorRunGit {
  branches: CursorRunGitBranch[];
}

export interface CursorAgent {
  id: string;
  status: "ACTIVE" | "ARCHIVED";
  env: CursorAgentEnvironment;
  url: string;
  createdAt: string;
  updatedAt: string;
  name?: string;
  latestRunId?: string;
  repos?: CursorRepoConfig[];
  workOnCurrentBranch?: boolean;
  autoCreatePR?: boolean;
  skipReviewerRequest?: boolean;
}

export interface CursorRun {
  id: string;
  agentId: string;
  status: CursorRunStatus;
  createdAt: string;
  updatedAt: string;
  durationMs?: number;
  result?: string;
  git?: CursorRunGit;
}

export interface CursorCreateAgentRequest {
  prompt: {
    text: string;
  };
  agentId: string;
  model?: CursorModelRef;
  name?: string;
  env?: CursorAgentEnvironment;
  repos?: CursorRepoConfig[];
  workOnCurrentBranch?: boolean;
  autoCreatePR?: boolean;
  skipReviewerRequest?: boolean;
  mode?: CursorAgentMode;
}

export interface CursorCreateAgentResponse {
  agent: CursorAgent;
  run: CursorRun;
}

export interface CursorCreateRunRequest {
  prompt: {
    text: string;
  };
  mode?: CursorAgentMode;
}

export interface CursorCreateRunResponse {
  run: CursorRun;
}

export interface CursorCloudRunnerOptions {
  /** Explicit GitHub repository URL. Omit to discover origin from the job cwd. */
  repo?: string;
  /** Explicit multi-repository configuration. Mutually exclusive with repo. */
  repos?: CursorRepoConfig[];
  /** Branch name or commit SHA. Omit to use the current local branch. */
  startingRef?: string;
  /** Existing GitHub pull request to continue. */
  prUrl?: string;
  /** Explicit model ID or model reference. Omit to use Cursor's configured default. */
  model?: string | CursorModelRef;
  name?: string;
  env?: CursorAgentEnvironment;
  mode?: CursorAgentMode;
  workOnCurrentBranch?: boolean;
  autoCreatePR?: boolean;
  skipReviewerRequest?: boolean;
  /** Allow dispatch when the local worktree has modified or untracked files. */
  allowDirty?: boolean;
  /** Allow dispatch from a local ref that has no upstream or contains unpushed commits. */
  allowUnpushed?: boolean;
  /** Disable all local git safety checks. Requires an explicit repo, repos, or noRepo. */
  skipLocalPreflight?: boolean;
  /** Create a repository-free Cursor agent. */
  noRepo?: boolean;
}
