import path from "node:path";
import { applyBackendNetworkDefaults } from "../../../launcher/network-defaults.mjs";
import { setSafeOutboundTransport } from "../../features/core/services/safe-outbound-request-service";
import { nodePinnedOutboundTransport } from "../../features/core/utils/safe-outbound-node-transport";
import { BackgroundWorkerEnvironmentService } from "../../features/background-workers/services/background-worker-environment-service";
import { startBackgroundWorkersRuntime } from "../../features/background-workers/workers/runtime";

async function main(): Promise<void> {
  applyBackendNetworkDefaults();
  setSafeOutboundTransport(nodePinnedOutboundTransport);
  const repositoryRoot =
    process.env.MEMEX_BACKEND_REPO_ROOT ??
    path.resolve(__dirname, "../../../..");
  const environment = new BackgroundWorkerEnvironmentService({
    repositoryRoot,
  });
  if (!process.env.MEMEX_RUNTIME_MODE) environment.initializeEnvironment();
  const runners = [
    ...environment.getEnabledRunnerNames(),
    "pdf-ingestion",
    "auto-tagging-backfill",
    "named-entity-indexing",
    ...(process.env.QDRANT_SYNC_ENABLED === "true"
      ? ["qdrant-search-sync"]
      : []),
    "save-content-bulk-import",
    "x-history-import",
    "media-transcription",
    "chat-thread-indexing",
    "x-sync-sweep",
    "model-catalog-refresh",
    "content-body-cleanup",
    "content-indexing-resume",
  ];
  environment.setEnabledRunnerNames(runners);
  await startBackgroundWorkersRuntime();
}

void main().catch((error: unknown) => {
  console.error("[background-workers] startup failed", error);
  process.exit(1);
});
