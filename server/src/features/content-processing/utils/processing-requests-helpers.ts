import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type {
  ContentProcessingRequestUpdate,
  ContentProcessingStageAttemptsColumn,
} from "../storage/types";

export type StageColumns = {
  status: keyof ContentProcessingRequestUpdate;
  attempts: ContentProcessingStageAttemptsColumn;
  error: keyof ContentProcessingRequestUpdate;
  startedAt: keyof ContentProcessingRequestUpdate;
  finishedAt: keyof ContentProcessingRequestUpdate;
};

export function toCommonJson(value: unknown): CommonJson {
  return value as CommonJson;
}

export function nowIso(): string {
  return new Date().toISOString();
}
