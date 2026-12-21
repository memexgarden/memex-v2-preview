# Deployment and release

## Gate

1. Confirm the target, baseline, recovery procedure and required approvals before remote writes. Deploy only the authorized, verified revision. Check migration compatibility and preserve applied migrations. Stop if a required guide, target or approval is unavailable.
2. Use the active project's `deployment/AGENTS.md` for the steps it defines, including staging, rollout, recovery and live checks. Monitor an existing rollout for this revision. Never start a duplicate.
3. For steps the project leaves open, use the [installation's configured update channel](../../../.agents/core/deployment/install-memex.md#finish-in-the-memex-ui) and the [self-hosted release procedure](../../../client/touchpoints/self-hosting/README.md#release-pipeline). A fork needs its own verified artifact. Never reinstall or substitute an official build.
4. Confirm the running revision, canonical origin, readiness and a safe read of the changed flow. Only then update `memex.deployedCommit` on a fork. On failure report the last confirmed live revision and resume from the failed stage after recovery.
