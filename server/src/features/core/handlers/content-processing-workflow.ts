export type ContentProcessingWorkflow = {
  createContentProcessingRequest: typeof import("../../content-processing/utils/create-content-processing-request").createContentProcessingRequest;
  createQueuedContentProcessingChild: typeof import("../../content-processing/utils/create-content-processing-request").createQueuedContentProcessingChild;
  failCurrentContentProcessingStage: typeof import("../../content-processing/utils/processing-requests").failCurrentContentProcessingStage;
  findActiveContentProcessingRequestForContentEntity: typeof import("../../content-processing/utils/processing-requests").findActiveContentProcessingRequestForContentEntity;
  loadContentProcessingRequest: typeof import("../../content-processing/utils/processing-requests").loadContentProcessingRequest;
  markContentProcessingPipelineCompleted: typeof import("../../content-processing/utils/processing-requests").markContentProcessingPipelineCompleted;
  markContentProcessingStageCompleted: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageCompleted;
  markContentProcessingStageFailedAndContinue: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageFailedAndContinue;
  markContentProcessingStageRunning: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageRunning;
  markContentProcessingStageSkipped: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageSkipped;
  patchContentProcessingResult: typeof import("../../content-processing/utils/processing-requests").patchContentProcessingResult;
  restartFailedContentProcessingRequestById: typeof import("../../content-processing/utils/create-content-processing-request").restartFailedContentProcessingRequestById;
  waitForContentProcessingStage: typeof import("../../content-processing/utils/wait-for-content-processing-stage").waitForContentProcessingStage;
};
