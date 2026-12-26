import { resolveFunctionsEndpoint } from "@app/common/features/core/utils/instance/function-endpoint";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { resolve } from "node:path";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import { PdfIngestionLogic } from "../../../pdf-ingestion/logic/pdf-ingestion-logic";
import { saveContentEntity } from "../../../page-interactions/handlers/save-content-entity";
import { PdfDocumentRendererService } from "../../../pdf-ingestion/services/pdf-document-renderer-service";
import { PdfIngestionService } from "../../../pdf-ingestion/services/pdf-ingestion-service";
import { PdfIngestionStorage } from "../../../pdf-ingestion/storage/pdf-ingestion-storage";
import type {
  PdfIngestionCall,
  PdfIngestionInitializeInput,
  PdfIngestionRunnerConfig,
} from "../../../pdf-ingestion/types";
import { DEFAULT_PAGE_JOB_MAX_ATTEMPTS } from "../../../pdf-ingestion/utils/pdf-page-scheduling";
import { captureBackendSentryException } from "../../../core/errors/process-error-handler";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import { createBackendServices } from "../../../core/live/backend-services";
import { createObjectStorageService } from "../../../core/live/object-storage";
import type { BackendDatabaseClient } from "../../../core/database/database";
import {
  createWorkerFunctionDeps,
  createWorkerDatabaseClient,
  getOptionalEnv,
  getRequiredEnv,
} from "../dependencies";
import {
  getWorkerPayload,
  isWorkerPayload,
  parsePositiveInteger,
  type BackgroundWorkerActivityReporter,
} from "../../types";
import { createRunnerLogger } from "../../utils/runner-logger";
import { createDirectWork } from "../../../core/utils/direct-work";

function getTimeoutMs(name: string): number | undefined {
  const value = parsePositiveInteger(getOptionalEnv(name), 0);
  return value || undefined;
}

function createPdfIngestionService(
  logger: LoggerServiceInterface,
): PdfIngestionService {
  const apiKeyCandidates = [
    ["MEMEX_FUNCTIONS_API_KEY", getOptionalEnv("MEMEX_FUNCTIONS_API_KEY")],
    ["MEMEX_ANON_KEY", getOptionalEnv("MEMEX_ANON_KEY")],
    ["ANON_KEY", getOptionalEnv("ANON_KEY")],
    ["MEMEX_SERVICE_ROLE_KEY", getOptionalEnv("MEMEX_SERVICE_ROLE_KEY")],
  ];
  const selectedApiKey = apiKeyCandidates.find(([, value]) => value);
  return new PdfIngestionService({
    logger,
    functionsUrl: resolveFunctionsEndpoint(
      getOptionalEnv("MEMEX_API_URL"),
      getOptionalEnv("MEMEX_FUNCTIONS_URL"),
    ),
    backgroundWorkerServiceToken: getRequiredEnv(
      "BACKGROUND_WORKER_SERVICE_TOKEN",
    ),
    functionsApiKey: selectedApiKey?.[1] ?? "",
    functionsApiKeySource: selectedApiKey?.[0] ?? "none",
    indexTimeoutMs: getTimeoutMs("PDF_INDEX_TRIGGER_TIMEOUT_MS"),
    autoTagTimeoutMs:
      getTimeoutMs("PDF_AUTO_TAG_TRIGGER_TIMEOUT_MS") ??
      getTimeoutMs("PDF_INDEX_TRIGGER_TIMEOUT_MS"),
    fetchImpl: globalThis.fetch.bind(globalThis),
  });
}

function createRunnerConfig(): PdfIngestionRunnerConfig {
  return {
    documentConcurrency: parsePositiveInteger(
      process.env.PDF_INGESTION_RUNNER_CLAIM_BATCH_SIZE,
      1,
    ),
    pageJobMaxAttempts: parsePositiveInteger(
      process.env.PDF_INGESTION_PAGE_MAX_ATTEMPTS,
      DEFAULT_PAGE_JOB_MAX_ATTEMPTS,
    ),
    pageClaimBatchSize: parsePositiveInteger(
      process.env.PDF_INGESTION_PAGE_CLAIM_BATCH_SIZE,
      40,
    ),
  };
}

function getRendererEntryPath(): string {
  return (
    getOptionalEnv("MEMEX_PDF_RENDERER_ENTRY_PATH") ||
    resolve(__dirname, "../pdf-document-renderer.ts")
  );
}

function createLogic(
  db: BackendDatabaseClient,
  childProcessEntryPath: string,
): PdfIngestionLogic {
  const services = createBackendServices();
  return new PdfIngestionLogic({
    storage: {
      pdfIngestion: new PdfIngestionStorage({
        db,
        objectStorage: createObjectStorageService({ logger: services.logger }),
      }),
    },
    services: {
      pdfIngestion: createPdfIngestionService(
        new ConsoleLoggerService({ minLevel: "info" }),
      ),
      pdfDocumentRenderer: new PdfDocumentRendererService({
        logger: services.logger,
        childProcessEntryPath,
      }),
      openRouter: services.openRouter,
      workOwnership: services.workOwnership,
      logger: services.logger,
      safeOutboundRequests: services.safeOutboundRequests,
    },
    sourceFetchTimeoutMs: parsePositiveInteger(
      getOptionalEnv("PDF_SOURCE_FETCH_TIMEOUT_MS"),
      60_000,
    ),
    sourceStorageBucket:
      getOptionalEnv("PDF_SOURCE_STORAGE_BUCKET") || "pdf-assets",
    openRouterHeaders: {
      ...(getOptionalEnv("OPENROUTER_HTTP_REFERER")
        ? { "HTTP-Referer": getOptionalEnv("OPENROUTER_HTTP_REFERER") }
        : {}),
      ...(getOptionalEnv("OPENROUTER_X_TITLE")
        ? { "X-Title": getOptionalEnv("OPENROUTER_X_TITLE") }
        : {}),
    },
    saveContentEntityDeps: createWorkerFunctionDeps({
      db,
      requestUrl: "http://localhost/background-workers/pdf-ingestion",
    }),
    saveContentEntityFn: saveContentEntity,
  });
}

function isPdfMetadata(value: unknown): value is Partial<PdfContentEntity> {
  if (!isWorkerPayload(value)) return false;
  for (const key of [
    "id",
    "user_id",
    "external_id",
    "title",
    "keywords",
    "abstract",
    "image_url",
    "url",
    "canonical_fingerprint",
  ] as const) {
    if (value[key] !== undefined && typeof value[key] !== "string")
      return false;
  }
  for (const key of [
    "created_at",
    "updated_at",
    "published_at",
    "page_count",
  ] as const) {
    if (value[key] !== undefined && typeof value[key] !== "number")
      return false;
  }
  for (const key of [
    "tag_ids",
    "reference_content_ids",
    "authors",
    "source_urls",
  ] as const) {
    const entry = value[key];
    if (
      entry !== undefined &&
      (!Array.isArray(entry) ||
        !entry.every((item) => typeof item === "string"))
    )
      return false;
  }
  if (value.type !== undefined && value.type !== "pdf") return false;
  if (
    value.abstract_source !== undefined &&
    value.abstract_source !== "explicit" &&
    value.abstract_source !== "generated"
  )
    return false;
  if (
    value.tag_ratings !== undefined &&
    (!isWorkerPayload(value.tag_ratings) ||
      !Object.values(value.tag_ratings).every(
        (rating) => rating === null || typeof rating === "number",
      ))
  )
    return false;
  return true;
}

function normalizeInitializeInput(
  payload: unknown,
): PdfIngestionInitializeInput {
  if (
    !isWorkerPayload(payload) ||
    typeof payload.userId !== "string" ||
    !payload.userId.trim()
  ) {
    throw new Error("PDF initialization userId is required");
  }
  const input: PdfIngestionInitializeInput = { userId: payload.userId };
  if (payload.sourceUrl !== undefined) {
    if (typeof payload.sourceUrl !== "string")
      throw new Error("PDF sourceUrl must be a string");
    input.sourceUrl = payload.sourceUrl;
  }
  if (payload.sourceStorage !== undefined) {
    const source = payload.sourceStorage;
    if (!isWorkerPayload(source) || typeof source.storagePath !== "string")
      throw new Error("PDF source storagePath is required");
    if (source.bucket !== undefined && source.bucket !== "pdf-assets")
      throw new Error("PDF source bucket must be pdf-assets");
    input.sourceStorage = {
      storagePath: source.storagePath,
      ...(source.bucket === "pdf-assets" ? { bucket: source.bucket } : {}),
    };
    for (const key of ["sourceFileName", "temporaryUploadId"] as const) {
      if (source[key] !== undefined && typeof source[key] !== "string")
        throw new Error(`PDF source ${key} must be a string`);
      if (typeof source[key] === "string")
        input.sourceStorage[key] = source[key];
    }
  }
  if (payload.metadata !== undefined) {
    if (!isPdfMetadata(payload.metadata))
      throw new Error("PDF metadata must be a valid PDF content entity");
    input.metadata = payload.metadata;
  }
  if (payload.processingRequestId !== undefined) {
    if (typeof payload.processingRequestId !== "string")
      throw new Error("PDF processingRequestId must be a string");
    input.processingRequestId = payload.processingRequestId;
  }
  if (payload.maxBillablePages !== undefined) {
    if (
      typeof payload.maxBillablePages !== "number" ||
      !Number.isFinite(payload.maxBillablePages)
    )
      throw new Error("PDF maxBillablePages must be a number");
    input.maxBillablePages = payload.maxBillablePages;
  }
  return input;
}

export function createPdfIngestionRunner({
  activity,
  db = createWorkerDatabaseClient(),
  childProcessEntryPath = getRendererEntryPath(),
  consoleLike,
  logic = createLogic(db, childProcessEntryPath),
}: {
  activity?: BackgroundWorkerActivityReporter;
  db?: BackendDatabaseClient;
  childProcessEntryPath?: string;
  consoleLike?: Pick<Console, "log" | "warn" | "error">;
  logic?: Pick<PdfIngestionLogic, "createRunner" | "initializePdfSource">;
} = {}) {
  const config = createRunnerConfig();
  const runner = logic.createRunner(config);
  const logger = createRunnerLogger(consoleLike);
  const stopping = new AbortController();

  const reportFailure = async (
    context: "pdf-ingestion:job" | "pdf-ingestion:recovery",
    error: unknown,
    extras?: Record<string, string>,
  ): Promise<void> => {
    logger.error("[pdf-ingestion-runner] work failed", {
      context,
      ...extras,
      error,
    });
    await captureBackendSentryException(error, { context, extras });
  };

  const work = createDirectWork({
    runnerName: "pdf-ingestion",
    // The runner limits open PDFs and pages itself: a slot for a whole PDF
    // would make small PDFs wait for a large one.
    concurrency: Number.MAX_SAFE_INTEGER,
    keyOf: (call: PdfIngestionCall) => call.jobId,
    run: (call) => runner.run(call),
    activity,
  });

  const startJob = (call: PdfIngestionCall): void => {
    void work.submit(call).catch((error) => {
      // An interrupted job stays unfinished, and the next start resumes it.
      if (stopping.signal.aborted) return;
      return reportFailure("pdf-ingestion:job", error, { jobId: call.jobId });
    });
  };

  const resumeUnfinishedJobs = async (): Promise<{ resumed: number }> => {
    const jobIds = await runBoundaryEffect(runner.listUnfinishedJobIds());
    for (const jobId of jobIds) startJob({ jobId, recovery: true });
    if (jobIds.length > 0) {
      logger.info("[pdf-ingestion-runner] resuming unfinished jobs", {
        jobCount: jobIds.length,
      });
    }
    return { resumed: jobIds.length };
  };

  return {
    async start() {
      await resumeUnfinishedJobs().catch((error) =>
        reportFailure("pdf-ingestion:recovery", error),
      );
      await runBoundaryEffect(runner.endOldJobs(), {
        signal: stopping.signal,
      }).catch((error) => {
        if (stopping.signal.aborted) return;
        return reportFailure("pdf-ingestion:recovery", error);
      });
    },
    async stop() {
      stopping.abort();
      await work.stop();
    },
    /** Without a job ID it starts the jobs that a database function queued. */
    async run(payload: unknown = {}) {
      const { jobId } = getWorkerPayload(payload);
      if (jobId === undefined) return resumeUnfinishedJobs();
      if (typeof jobId !== "string" || !jobId.trim())
        throw new Error("PDF ingestion jobId must be a string");
      return work.submit({ jobId: jobId.trim(), recovery: false });
    },
    initializeSource: (payload: unknown) =>
      runBoundaryEffect(
        logic.initializePdfSource({
          payload: normalizeInitializeInput(payload),
          startIngestion: (jobId) => startJob({ jobId, recovery: false }),
          pageJobMaxAttempts: config.pageJobMaxAttempts,
        }),
      ),
  };
}
