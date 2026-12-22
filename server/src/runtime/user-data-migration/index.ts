import { backendLogger } from "../../features/core/live/backend-logger";
import { createMigrationWorkerAdmin } from "../../features/core/live/create-migration-worker-admin";
import { createProcessSentryService } from "../../features/core/live/create-process-sentry-service";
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

function validateEnvironment(): void {
  const missingEnvNames = REQUIRED_ENV_NAMES.filter(
    (name) => !process.env[name]?.trim(),
  );
  if (missingEnvNames.length > 0) {
    throw new Error(
      `Missing required user-data migration worker env vars: ${missingEnvNames.join(", ")}`,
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
    reportSweepError: (error) =>
      sentry.captureException(error, {
        context: "user-data-migration.sweep",
      }),
  });
  const consoleLike = console;

  let stopping = false;
  const { adminLogic, httpService } = createMigrationWorkerAdmin(runner);
  const server = httpService.createServer(
    (input) => adminLogic.execute(input),
    (token) =>
      stopping
        ? Promise.resolve({
            status: 503,
            body: { error: "worker_stopping" },
          })
        : adminLogic.wakeQueue(token, () => runner.start({ untilIdle: true })),
  );

  server.listen(port, "0.0.0.0", () => {
    backendLogger.info("[user-data-migration-worker] listening", { port });
  });

  async function stop(signal: string): Promise<void> {
    if (stopping) return;
    stopping = true;
    backendLogger.info("[user-data-migration-worker] stopping", { signal });
    server.close();
    await runner.stop();
  }

  process.once("SIGINT", () => void stop("SIGINT"));
  process.once("SIGTERM", () => void stop("SIGTERM"));
}

void main().catch((error: unknown) => {
  backendLogger.error("[user-data-migration-worker] startup failed", {
    error,
  });
  process.exit(1);
});
