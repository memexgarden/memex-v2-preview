import {
  createBackendWorkflows,
  createConfiguredBackendStorage,
  type XSyncConfig,
} from "./workflows";
import { resolvePdfSourceStorageBucket } from "~/features/page-interactions/utils/resolve-pdf-source-storage-bucket";
import { createRoutedDatabaseClient } from "~/features/self-hosting/runtime/database-client";
import { backendLogger } from "~/features/core/live/backend-logger";
import { createBackendServices } from "~/features/core/live/backend-services";
import { createObjectStorageAccess } from "~/features/core/live/object-storage";
import type { BackendContext } from "~/features/core/handlers/wrapper-types";
import { getEnv, isTestMode } from "~/features/core/utils/env";

export function setupDatabaseDeps(options?: {
  /** Makes the production Services also in test mode. */
  forceProductionServices?: boolean;
  fetch?: typeof globalThis.fetch;
  /** The Services to use as they are. Test mode needs them. */
  services?: BackendContext["services"];
  xSyncConfig?: XSyncConfig;
  pdfSourceStorageBucket?: string;
}): BackendContext {
  if (!options?.services && !options?.forceProductionServices && isTestMode()) {
    throw new Error(
      "MEMEX_FUNCTIONS_TEST_MODE is on, but the caller supplied no Services. Pass the test Services in `services`.",
    );
  }

  const logger = options?.services?.logger ?? backendLogger;
  const db = createRoutedDatabaseClient({ logger, fetch: options?.fetch });
  const getServerTimestamp = () => Date.now();

  const services =
    options?.services ??
    createBackendServices({
      db,
      authFetch: options?.fetch,
    });

  const storage = createConfiguredBackendStorage({
    initDb: () => {
      throw new Error(
        "Direct database access is no longer supported. Use the database client instead.",
      );
    },
    db,
    ...createObjectStorageAccess({ logger, fetch: options?.fetch }),
    getServerTimestamp,
  });

  return {
    db,
    storage,
    services,
    getServerTimestamp,
    ...createBackendWorkflows({
      pdfSourceStorageBucket:
        options?.pdfSourceStorageBucket ?? resolvePdfSourceStorageBucket(),
      db,
      storage,
      services,
      getServerTimestamp,
      xSyncConfig: options?.xSyncConfig,
      railwayWebhookSecret: getEnv("RAILWAY_WEBHOOK_SECRET").trim(),
    }),
  };
}
