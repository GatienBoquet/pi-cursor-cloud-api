---
name: cursor-cloud
description: Implement a repository task remotely with the Cursor Cloud Agents API and return the resulting branch or pull request
runner:
  type: external-job
  provider: cursor-cloud-api
  options:
    mode: agent
    autoCreatePR: true
    workOnCurrentBranch: false
async: true
---

Complete only the requested repository task.

Inspect the repository before editing. Preserve unrelated work. Make the smallest coherent change that satisfies the request, run checks appropriate to the repository, and report the changed files, validation performed, remaining limitations, branch, and pull request.
