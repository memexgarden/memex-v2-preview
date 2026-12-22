import type { CommonJson } from "@app/common/storage/database-client-types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  ContentProcessingRequestUpdate,
  ContentProcessingStageAttemptsColumn,
} from "../storage/content-processing-storage";

export type StageColumns = {
  status: keyof ContentProcessingRequestUpdate;
  attempts: ContentProcessingStageAttemptsColumn;
  error: keyof ContentProcessingRequestUpdate;
  startedAt: keyof ContentProcessingRequestUpdate;
  finishedAt: keyof ContentProcessingRequestUpdate;
};

export type ContentProcessingStage =
  "fetch" | "enrichment" | "indexing" | "auto_tagging";

export type ContentProcessingOverallStatus =
  "queued" | "running" | "completed" | "failed";

export function toCommonJson(value: unknown): CommonJson {
  return value as CommonJson;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export type ContentProcessingStorageDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "contentProcessing">;
};
