#!/usr/bin/env bash
# The step "Look for markers of a passed pull request" of the action
# .github/actions/memex-find-markers. Its comment there gives the reason.
set -eo pipefail

lookup() {
  name="$1"
  key="$2"
  if ! count=$(KEY="$key" gh api "repos/$GITHUB_REPOSITORY/actions/caches?key=$key" --jq '[.actions_caches[] | select(.key == env.KEY)] | length'); then
    echo "::warning::Cache lookup failed for $name, so the job runs."
    count=0
  fi
  if [ "$count" -gt 0 ]; then found=true; else found=false; fi
  echo "$name=$found" >> "$GITHUB_OUTPUT"
}
lookup app-found "$APP_KEY"
lookup scripts-found "$SCRIPTS_KEY"
lookup browser-found "$BROWSER_KEY"
lookup live-start-found "$LIVE_START_KEY"
lookup distributions-found "$DISTRIBUTIONS_KEY"
