import path from "node:path";
import { applyBackendNetworkDefaults } from "../../../launcher/network-defaults.mjs";
import { createBackgroundWorkerEnvironment } from "../../features/core/live/create-background-worker-environment";
import { installNodeOutboundTransport } from "../../features/core/live/install-node-outbound-transport";
import { createWorkerLockService } from "../../features/background-workers/workers/dependencies";
import { startBackgroundWorkersRuntime } from "../../features/background-workers/workers/runtime";

async function main(): Promise<void> {
  applyBackendNetworkDefaults();
  installNodeOutboundTransport();
  const repositoryRoot =
    process.env.MEMEX_BACKEND_REPO_ROOT ??
    path.resolve(__dirname, "../../../..");
  const environment = createBackgroundWorkerEnvironment(repositoryRoot);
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
    "x-sync-sweep",
    "content-body-cleanup",
  ];
  environment.setEnabledRunnerNames(runners);
  await startBackgroundWorkersRuntime(undefined, {
    waitForPredecessor: (signal) =>
      createWorkerLockService("memex-background-workers").waitForPredecessor({
        lockName: "memex-background-workers:process",
        signal,
        onClientError: (error) => {
          if (!signal.aborted)
            console.error("[background-workers] process lock lost", error);
        },
      }),
  });
}

void main().catch((error: unknown) => {
  console.error("[background-workers] startup failed", error);
  process.exit(1);
});
