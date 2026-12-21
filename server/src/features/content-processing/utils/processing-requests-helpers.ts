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
