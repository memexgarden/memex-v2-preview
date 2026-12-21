export type ContentProcessingWorkflow = {
    createContentProcessingRequest: typeof import('../features/content-processing/logic/processing-requests').createContentProcessingRequest
    createQueuedContentProcessingChild: typeof import('../features/content-processing/logic/processing-requests').createQueuedContentProcessingChild
    failCurrentContentProcessingStage: typeof import('../features/content-processing/logic/processing-requests').failCurrentContentProcessingStage
    findActiveContentProcessingRequestForContentEntity: typeof import('../features/content-processing/logic/processing-requests').findActiveContentProcessingRequestForContentEntity
    loadContentProcessingRequest: typeof import('../features/content-processing/logic/processing-requests').loadContentProcessingRequest
    markContentProcessingPipelineCompleted: typeof import('../features/content-processing/logic/processing-requests').markContentProcessingPipelineCompleted
    markContentProcessingStageCompleted: typeof import('../features/content-processing/logic/processing-requests').markContentProcessingStageCompleted
    markContentProcessingStageFailedAndContinue: typeof import('../features/content-processing/logic/processing-requests').markContentProcessingStageFailedAndContinue
    markContentProcessingStageRunning: typeof import('../features/content-processing/logic/processing-requests').markContentProcessingStageRunning
    markContentProcessingStageSkipped: typeof import('../features/content-processing/logic/processing-requests').markContentProcessingStageSkipped
    patchContentProcessingResult: typeof import('../features/content-processing/logic/processing-requests').patchContentProcessingResult
    restartFailedContentProcessingRequestById: typeof import('../features/content-processing/logic/processing-requests').restartFailedContentProcessingRequestById
    waitForContentProcessingStage: typeof import('../features/content-processing/logic/processing-requests').waitForContentProcessingStage
}
