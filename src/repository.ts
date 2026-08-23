import { execFile } from "node:child_process";

import type { CursorCloudRunnerOptions, CursorRepoConfig } from "./types.ts";

interface LocalRepository {
  url: string;
  ref: string;
  dirty: boolean;
  upstream?: string;
  unpushed: number;
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-C", cwd, ...args],
      { encoding: "utf8", windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const detail = stderr.trim() || error.message;
          reject(new Error(`git ${args.join(" ")} failed: ${detail}`));
          return;
        }
        resolve(stdout.trim());
      },
    );
  });
}

function normalizeGitHubUrl(remote: string): string {
  const scpMatch = /^git@github\.com:([^/]+)\/(.+?)(?:\.git)?$/.exec(remote);
  if (scpMatch) return `https://github.com/${scpMatch[1]}/${scpMatch[2].replace(/\.git$/, "")}`;

  let url: URL;
  try {
    url = new URL(remote);
  } catch {
    throw new Error(`Git remote '${remote}' is not a supported GitHub URL.`);
  }
  if (url.hostname.toLowerCase() !== "github.com") {
    throw new Error(`Git remote '${remote}' is not hosted on github.com.`);
  }
  const path = url.pathname.replace(/^\/+/, "").replace(/\.git$/, "").replace(/\/$/, "");
  if (path.split("/").length !== 2) throw new Error(`Git remote '${remote}' does not identify a GitHub repository.`);
  return `https://github.com/${path}`;
}

async function inspectLocalRepository(cwd: string): Promise<LocalRepository> {
  const remote = await git(cwd, ["remote", "get-url", "origin"]);
  const branch = await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const ref = branch === "HEAD" ? await git(cwd, ["rev-parse", "HEAD"]) : branch;
  const dirty = (await git(cwd, ["status", "--porcelain"])).length > 0;

  let upstream: string | undefined;
  let unpushed = 0;
  try {
    upstream = await git(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
    const count = await git(cwd, ["rev-list", "--count", "@{upstream}..HEAD"]);
    unpushed = Number.parseInt(count, 10);
  } catch {
    upstream = undefined;
  }

  return {
    url: normalizeGitHubUrl(remote),
    ref,
    dirty,
    ...(upstream ? { upstream } : {}),
    unpushed: Number.isFinite(unpushed) ? unpushed : 0,
  };
}

function selectedLocalRef(options: CursorCloudRunnerOptions, repos: CursorRepoConfig[], local: LocalRepository): boolean {
  if (options.prUrl || repos[0]?.prUrl) return false;
  if (options.repos && !repos[0]?.startingRef) return false;
  if (repos[0]?.url.toLowerCase() !== local.url.toLowerCase()) return false;
  const selected = options.startingRef ?? repos[0]?.startingRef ?? local.ref;
  return selected === local.ref;
}

function normalizeRepositories(repos: CursorRepoConfig[]): CursorRepoConfig[] {
  return repos.map((repo) => ({ ...repo, url: normalizeGitHubUrl(repo.url) }));
}

export async function resolveRepositories(cwd: string, options: CursorCloudRunnerOptions): Promise<CursorRepoConfig[] | undefined> {
  if (options.noRepo) return options.env ? undefined : [];

  if (options.skipLocalPreflight) {
    if (options.repos) return normalizeRepositories(options.repos);
    if (options.repo) {
      return [{
        url: normalizeGitHubUrl(options.repo),
        ...(options.startingRef ? { startingRef: options.startingRef } : {}),
        ...(options.prUrl ? { prUrl: options.prUrl } : {}),
      }];
    }
    if (options.env) return undefined;
    throw new Error("skipLocalPreflight requires an explicit repo, repos, env, or noRepo option.");
  }

  if (options.env?.type === "cloud" && options.env.name && !options.repo && !options.repos) return undefined;

  const local = await inspectLocalRepository(cwd);
  if (local.dirty && !options.allowDirty) {
    throw new Error("The local worktree is dirty. Commit or stash changes, or set runner.options.allowDirty: true after confirming Cursor does not need them.");
  }

  const explicitRepoUrl = options.repo ? normalizeGitHubUrl(options.repo) : undefined;
  if (explicitRepoUrl && explicitRepoUrl.toLowerCase() !== local.url.toLowerCase() && !options.startingRef && !options.prUrl) {
    throw new Error("An explicit repo different from the local origin also requires startingRef or prUrl.");
  }

  const repos = options.repos
    ? normalizeRepositories(options.repos)
    : [{
        url: explicitRepoUrl ?? local.url,
        ...(options.startingRef ? { startingRef: options.startingRef } : { startingRef: local.ref }),
        ...(options.prUrl ? { prUrl: options.prUrl } : {}),
      }];

  if (selectedLocalRef(options, repos, local) && !options.allowUnpushed) {
    if (!local.upstream) {
      throw new Error(`Local ref '${local.ref}' has no upstream. Push it first or set runner.options.allowUnpushed: true.`);
    }
    if (local.unpushed > 0) {
      throw new Error(`Local ref '${local.ref}' has ${local.unpushed} unpushed commit(s). Push them before dispatching the cloud agent.`);
    }
  }

  return repos;
}
