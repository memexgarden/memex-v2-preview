# Deployment

Verify the owner, target, permissions, recovery path and revision before
remote writes. Follow the active project's deployment guide for its staged
rollout, approvals and recovery. Keep credentials outside the agent.
For unspecified steps use the installation's configured release mechanism.
Monitor any automatic rollout of the verified merge without starting another.
Confirm the live revision, readiness and changed flow before reporting success.
If no target exists, report that the change is merged only. If a required
target or guide is missing, stop and report the last completed stage.
