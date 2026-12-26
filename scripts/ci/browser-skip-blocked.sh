#!/usr/bin/env bash
# The step "Check whether this head failed a recent browser run" of the action
# .github/actions/memex-find-markers. Its comment there gives the reason.
set -eo pipefail

blocked=false
if ! runs=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?head_sha=$HEAD_SHA&event=pull_request&per_page=20" --jq '.workflow_runs[] | select(.id != (env.GITHUB_RUN_ID | tonumber)) | .id'); then
  blocked=true
else
  for id in $runs; do
    if ! found=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$id/jobs?filter=latest&per_page=100" --jq '[.jobs[] | select(.name == env.JOB and .conclusion != "skipped" and .conclusion != null)][0].conclusion // ""'); then
      blocked=true
      break
    fi
    if [ -n "$found" ]; then
      if [ "$found" != "success" ]; then
        blocked=true
      fi
      break
    fi
  done
fi
echo "Browser skip blocked for $HEAD_SHA: $blocked"
echo "blocked=$blocked" >> "$GITHUB_OUTPUT"
