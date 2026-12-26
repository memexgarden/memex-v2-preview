import { backendLogger } from "../../features/core/live/backend-logger";
import {
  createMigrationRecoveryLogic,
  createMigrationWorkerAdmin,
} from "../../features/core/live/create-migration-worker-admin";
import { createProcessSentryService } from "../../features/core/live/create-process-sentry-service";
import { getSharedWorkOwnershipService } from "../../features/core/live/work-ownership";
import { runBoundaryEffect } from "../../features/core/utils/boundary-effect";
import { applyBackendNetworkDefaults } from "../../../launcher/network-defaults.mjs";
import { createUserDataMigrationRunner } from "../../features/background-workers/workers/runners/user-data-migration";

const REQUIRED_ENV_NAMES = [
  "MEMEX_API_URL",
  "MEMEX_SERVICE_ROLE_KEY",
  "V1_FIREBASE_SERVICE_ACCOUNT_JSON",
  "V1_FIREBASE_API_KEY",
  "V1_PDF_STORAGE_WORKER_URL",
  "BACKGROUND_WORKER_SERVICE_TOKEN",
  "MIGRATION_WORKER_TOKEN",
];
const TRANSCRIPTION_WORKER_URL_ENV_NAMES = [
  "MEDIA_TRANSCRIPTION_WORKER_URL",
  "BACKGROUND_WORKERS_URL",
];
// The locks that mark a run as live need a database session of their own.
const DIRECT_DATABASE_URL_ENV_NAMES = [
  "MEMEX_DIRECT_DATABASE_URL",
  "BACKGROUND_WORKER_DATABASE_URL",
];

function validateEnvironment(): void {
  const missingEnvNames = REQUIRED_ENV_NAMES.filter(
    (name) => !process.env[name]?.trim(),
  );
  if (missingEnvNames.length > 0) {
    throw new Error(
      `Missing required user-data migration worker env vars: ${missingEnvNames.join(", ")}`,
    );
  }

  if (
    !DIRECT_DATABASE_URL_ENV_NAMES.some((name) => process.env[name]?.trim())
  ) {
    throw new Error(
      `Configure one direct database URL for the user-data migration worker: ${DIRECT_DATABASE_URL_ENV_NAMES.join(" or ")}`,
    );
  }

  const hasTranscriptionWorkerUrl = TRANSCRIPTION_WORKER_URL_ENV_NAMES.some(
    (name) => Boolean(process.env[name]?.trim()),
  );
  if (!hasTranscriptionWorkerUrl) {
    throw new Error(
      `Configure one transcription worker URL for the user-data migration worker: ${TRANSCRIPTION_WORKER_URL_ENV_NAMES.join(" or ")}`,
    );
  }
}

async function main(): Promise<void> {
  applyBackendNetworkDefaults();
  validateEnvironment();

  const port = Number.parseInt(process.env.PORT ?? "8080", 10);
  const sentry = createProcessSentryService();
  const runner = createUserDataMigrationRunner({
    recovery: createMigrationRecoveryLogic(),
    reportError: (error) =>
      sentry.captureException(error, { context: "user-data-migration.run" }),
    workOwnership: getSharedWorkOwnershipService(sentry),
  });

  let stopping = false;
  const { adminLogic, httpService } = createMigrationWorkerAdmin(runner);
  const server = httpService.createServer(
    (input) => adminLogic.execute(input),
    (token, payload) =>
      stopping
        ? { status: 503, body: { error: "worker_stopping" } }
        : adminLogic.startRun(token, payload),
  );

  server.listen(port, "0.0.0.0", () => {
    backendLogger.info("[user-data-migration-worker] listening", { port });
    void runBoundaryEffect(runner.start());
  });

  async function stop(signal: string): Promise<void> {
    if (stopping) return;
    stopping = true;
    backendLogger.info("[user-data-migration-worker] stopping", { signal });
    // Admin operations finish first: their requests keep the server open.
    const closed = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await runner.stop();
    await closed;
    // Interrupted imports may still have requests in flight. Their run is
    // free now, so they must not write next to the process that resumes it.
    process.exit(0);
  }

  // Each signal can come two times: systemd signals the whole service, and the
  // launcher then its child. Without a listener the second one ends the drain.
  process.on("SIGINT", () => void stop("SIGINT"));
  process.on("SIGTERM", () => void stop("SIGTERM"));
}

void main().catch((error: unknown) => {
  backendLogger.error("[user-data-migration-worker] startup failed", {
    error,
  });
  process.exit(1);
});
