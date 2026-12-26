import type { ContentProcessingOperations } from "../../content-processing/types";

export type ContentProcessingWorkflow = {
  createContentProcessingRequest: ContentProcessingOperations["createContentProcessingRequest"];
  createQueuedContentProcessingChild: ContentProcessingOperations["createQueuedContentProcessingChild"];
  endOldContentProcessingRequests: ContentProcessingOperations["endOldContentProcessingRequests"];
  failCurrentContentProcessingStage: ContentProcessingOperations["failCurrentContentProcessingStage"];
  findActiveContentProcessingRequestForContentEntity: ContentProcessingOperations["findActiveContentProcessingRequestForContentEntity"];
  loadContentProcessingRequest: ContentProcessingOperations["loadContentProcessingRequest"];
  markContentProcessingPipelineCompleted: ContentProcessingOperations["markContentProcessingPipelineCompleted"];
  markContentProcessingStageCompleted: ContentProcessingOperations["markContentProcessingStageCompleted"];
  markContentProcessingStageFailed: ContentProcessingOperations["markContentProcessingStageFailed"];
  markContentProcessingStageFailedAndContinue: ContentProcessingOperations["markContentProcessingStageFailedAndContinue"];
  markContentProcessingStageRunning: ContentProcessingOperations["markContentProcessingStageRunning"];
  markContentProcessingStageSkipped: ContentProcessingOperations["markContentProcessingStageSkipped"];
  patchContentProcessingResult: ContentProcessingOperations["patchContentProcessingResult"];
  restartFailedContentProcessingRequestById: ContentProcessingOperations["restartFailedContentProcessingRequestById"];
  waitForContentProcessingStage: ContentProcessingOperations["waitForContentProcessingStage"];
};
