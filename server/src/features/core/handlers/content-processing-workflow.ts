export type ContentProcessingWorkflow = {
  createContentProcessingRequest: typeof import("../../content-processing/utils/processing-requests").createContentProcessingRequest;
  createQueuedContentProcessingChild: typeof import("../../content-processing/utils/processing-requests").createQueuedContentProcessingChild;
  failCurrentContentProcessingStage: typeof import("../../content-processing/utils/processing-requests").failCurrentContentProcessingStage;
  findActiveContentProcessingRequestForContentEntity: typeof import("../../content-processing/utils/processing-requests").findActiveContentProcessingRequestForContentEntity;
  loadContentProcessingRequest: typeof import("../../content-processing/utils/processing-requests").loadContentProcessingRequest;
  markContentProcessingPipelineCompleted: typeof import("../../content-processing/utils/processing-requests").markContentProcessingPipelineCompleted;
  markContentProcessingStageCompleted: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageCompleted;
  markContentProcessingStageFailedAndContinue: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageFailedAndContinue;
  markContentProcessingStageRunning: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageRunning;
  markContentProcessingStageSkipped: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageSkipped;
  patchContentProcessingResult: typeof import("../../content-processing/utils/processing-requests").patchContentProcessingResult;
  restartFailedContentProcessingRequestById: typeof import("../../content-processing/utils/processing-requests").restartFailedContentProcessingRequestById;
  waitForContentProcessingStage: typeof import("../../content-processing/utils/processing-requests").waitForContentProcessingStage;
};
