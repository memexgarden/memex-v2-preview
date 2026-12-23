import { AutoTaggingBackfillRunnerService } from "../../auto-tagging/services/auto-tagging-backfill-runner-service";
import { HttpMediaTranscriptionRunnerService } from "../../page-interactions/services/http-media-transcription-runner-service";
import { HttpSaveContentBulkImportRunnerService } from "../../page-interactions/services/http-save-content-bulk-import-runner-service";
import { HttpNamedEntityIndexingRunnerService } from "../../named-entities/services/http-named-entity-indexing-runner-service";
import { PdfIngestionRunnerService } from "../../pdf-ingestion/services/pdf-ingestion-runner-service";
import { getEnv, isEmulator } from "../utils/env";

const DEFAULT_LOCAL_BACKGROUND_WORKERS_URL = "http://127.0.0.1:8082";

export function createPdfIngestionRunnerService() {
  return new PdfIngestionRunnerService({
    serviceUrl: (
      getEnv("PDF_INGESTION_WORKER_URL") ||
      getEnv("BACKGROUND_WORKERS_URL") ||
      (isEmulator() ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL : "")
    ).trim(),
    authToken: getEnv("BACKGROUND_WORKER_SERVICE_TOKEN"),
  });
}

export function createAutoTaggingBackfillRunnerService() {
  return new AutoTaggingBackfillRunnerService({
    serviceUrl:
      getEnv("AUTO_TAGGING_BACKFILL_WORKER_URL") ||
      getEnv("BACKGROUND_WORKERS_URL") ||
      (isEmulator() ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL : ""),
    authToken: getEnv("BACKGROUND_WORKER_SERVICE_TOKEN"),
  });
}

export function createSaveContentBulkImportRunnerService() {
  return new HttpSaveContentBulkImportRunnerService({
    serviceUrl: (
      getEnv("SAVE_CONTENT_BULK_IMPORT_WORKER_URL") ||
      getEnv("BACKGROUND_WORKERS_URL") ||
      (isEmulator() ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL : "")
    ).trim(),
    authToken: getEnv("BACKGROUND_WORKER_SERVICE_TOKEN"),
  });
}

export function createMediaTranscriptionRunnerService() {
  return new HttpMediaTranscriptionRunnerService({
    serviceUrl: (
      getEnv("MEDIA_TRANSCRIPTION_WORKER_URL") ||
      getEnv("BACKGROUND_WORKERS_URL") ||
      (isEmulator() ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL : "")
    ).trim(),
    authToken: getEnv("BACKGROUND_WORKER_SERVICE_TOKEN"),
  });
}

export function createNamedEntityIndexingRunnerService() {
  return new HttpNamedEntityIndexingRunnerService({
    serviceUrl: (
      getEnv("BACKGROUND_WORKERS_URL") ||
      (isEmulator() ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL : "")
    ).trim(),
    authToken: getEnv("BACKGROUND_WORKER_SERVICE_TOKEN"),
  });
}
