import {
  markContentProcessingStageCompleted,
  markContentProcessingStageFailed,
  markContentProcessingStageRunning,
  markContentProcessingStageSkipped,
  reconcileContentProcessingRequest,
  recordAiConnectionUnavailable,
  recordSummaryAiConnectionUnavailable,
} from "~/features/content-processing/utils/processing-requests";
import type { FunctionHandlerDeps } from "../handlers/types";

export function createContentProcessingWorkflow(): FunctionHandlerDeps["contentProcessingWorkflow"] {
  return {
    markContentProcessingStageCompleted,
    markContentProcessingStageFailed,
    markContentProcessingStageRunning,
    markContentProcessingStageSkipped,
    reconcileContentProcessingRequest,
    recordAiConnectionUnavailable,
    recordSummaryAiConnectionUnavailable,
  };
}
