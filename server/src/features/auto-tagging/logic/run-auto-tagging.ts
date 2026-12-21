import type { FunctionHandlerDeps } from '../../../functions/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { captureBackendSentryException } from '../../../runtime/core/process-error-handler'
import { needsRequiredMediaEnrichment } from '../../../utils/required-media-ready'
import {
    markContentProcessingStageCompleted,
    markContentProcessingStageFailed,
    markContentProcessingStageRunning,
    markContentProcessingStageSkipped,
    reconcileContentProcessingRequest,
    recordAiConnectionUnavailable,
} from '../../content-processing/logic/processing-requests'
import type { AutoTaggingStorage } from '../storage'
import { AutoTaggingLogic, type AutoTaggingAiEvaluation } from './index'
import { ProviderRuntimeAutoTaggingLogic } from './provider-runtime-classification'

export type RunAutoTaggingResult = {
    appliedTagIds: string[]
    aiEvaluations?: AutoTaggingAiEvaluation[]
    skippedAiReason?: string
    skippedReason?: string
    errorMessage?: string
}

function buildAutoTaggingLogic(
    deps: FunctionHandlerDeps,
    userId: string,
    storage: AutoTaggingStorage,
): AutoTaggingLogic {
    return new AutoTaggingLogic({
        storage,
        contentBodies: deps.storage.contentBodies,
        aiService: new ProviderRuntimeAutoTaggingLogic(
            deps.aiRuntimeWorkflow,
            userId,
        ),
        billingStorage: deps.storage,
    })
}

function isSelectorContentType(contentType?: string | null): boolean {
    return contentType === 'selector'
}

async function resolveContentType(params: {
    storage: AutoTaggingStorage
    contentEntityId: string
    contentType?: string | null
}): Promise<string | null> {
    if (params.contentType != null) {
        return params.contentType
    }

    return params.storage.getContentType(params.contentEntityId)
}

async function markAutoTaggingSkippedForSelector(params: {
    deps: FunctionHandlerDeps
    requestId?: string
}): Promise<void> {
    await markContentProcessingStageSkipped({
        deps: params.deps,
        requestId: params.requestId,
        stage: 'auto_tagging',
        completeOverall: true,
        resultPatch: {
            autoTagging: {
                skipped: true,
                reason: 'selector-content',
            },
        },
    })
}

async function claimAutoTaggingRequest(params: {
    deps: FunctionHandlerDeps
    requestId: string
}): Promise<boolean> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const request = await params.deps.storage.contentProcessing.loadRequest(
            params.requestId,
        )
        if (
            !request ||
            request.fetch_status !== 'completed' ||
            request.auto_tagging_status !== 'pending'
        ) {
            return false
        }
        const claimed =
            await params.deps.storage.contentProcessing.updateRequestIfUnchanged(
                {
                    requestId: params.requestId,
                    updatedAt: request.updated_at,
                    patch: {
                        auto_tagging_status: 'running',
                        auto_tagging_attempts:
                            (request.auto_tagging_attempts ?? 0) + 1,
                        auto_tagging_started_at: new Date().toISOString(),
                        auto_tagging_error: null,
                        auto_tagging_finished_at: null,
                    },
                },
            )
        if (claimed) {
            await reconcileContentProcessingRequest({
                deps: params.deps,
                requestId: params.requestId,
            })
            return true
        }
    }
    throw new Error(
        `Could not claim auto-tagging request ${params.requestId} after concurrent updates`,
    )
}

export async function runAutoTaggingForContentEntity(params: {
    deps: FunctionHandlerDeps
    userId: string | null | undefined
    contentEntityId: string
    contentType?: string | null
    processingRequestId?: string
    ruleIds?: string[]
    stageAlreadyRunning?: boolean
}): Promise<RunAutoTaggingResult> {
    const storage = params.deps.storage.autoTagging
    const userId = params.userId?.trim()
    let contentTypeResolved = false

    try {
        const contentType = await resolveContentType({
            storage,
            contentEntityId: params.contentEntityId,
            contentType: params.contentType,
        })
        contentTypeResolved = true

        if (isSelectorContentType(contentType)) {
            await markAutoTaggingSkippedForSelector({
                deps: params.deps,
                requestId: params.processingRequestId,
            })
            return { appliedTagIds: [], skippedReason: 'selector-content' }
        }

        if (!userId) {
            await markContentProcessingStageSkipped({
                deps: params.deps,
                requestId: params.processingRequestId,
                stage: 'auto_tagging',
                resultPatch: {
                    autoTagging: {
                        skipped: true,
                        reason: 'missing-user',
                    },
                },
            })
            return { appliedTagIds: [], skippedReason: 'missing-user' }
        }

        const [readableContentEntityId] =
            await storage.listReadableContentEntityIds({
                userId,
                contentEntityIds: [params.contentEntityId],
            })
        const entity = readableContentEntityId
            ? await storage.getContentEntityRow(readableContentEntityId)
            : null
        if (!entity) {
            throw new Error('Auto-tagging content could not be loaded')
        }
        if (
            needsRequiredMediaEnrichment({
                ...entity.metadata,
                type: entity.type,
            } as Partial<ContentEntity>)
        ) {
            if (params.processingRequestId && !params.stageAlreadyRunning) {
                const request =
                    await params.deps.storage.contentProcessing.loadRequest(
                        params.processingRequestId,
                    )
                if (request?.enrichment_status !== 'failed') {
                    return {
                        appliedTagIds: [],
                        skippedReason: 'awaiting-required-enrichment',
                    }
                }
            }
            throw new Error('Auto-tagging requires completed media enrichment')
        }
        if (!params.stageAlreadyRunning && params.processingRequestId) {
            const claimed = await claimAutoTaggingRequest({
                deps: params.deps,
                requestId: params.processingRequestId,
            })
            if (!claimed) {
                return {
                    appliedTagIds: [],
                    skippedReason: 'already-dispatched',
                }
            }
        } else if (!params.stageAlreadyRunning) {
            await markContentProcessingStageRunning({
                deps: params.deps,
                requestId: params.processingRequestId,
                stage: 'auto_tagging',
            })
        }

        const result = await buildAutoTaggingLogic(
            params.deps,
            userId,
            storage,
        ).applyAutoTagging({
            userId,
            contentEntityId: params.contentEntityId,
            ruleIds: params.ruleIds,
        })

        await markContentProcessingStageCompleted({
            deps: params.deps,
            requestId: params.processingRequestId,
            stage: 'auto_tagging',
            contentEntityId: params.contentEntityId,
            contentType,
            resultPatch: {
                autoTagging: {
                    appliedTagIds: result.appliedTagIds,
                    aiEvaluations: result.aiEvaluations,
                    skippedAiReason: result.skippedAiReason,
                },
            },
        })

        return result
    } catch (error) {
        if (!contentTypeResolved && !params.stageAlreadyRunning) {
            throw error
        }

        params.deps.services.backendSentry?.captureException(error, {
            context: 'auto-tagging:classification',
            extras: {
                contentEntityId: params.contentEntityId,
                userId,
                processingRequestId: params.processingRequestId,
            },
        })
        console.warn('Auto-tagging failed without blocking save processing', {
            contentEntityId: params.contentEntityId,
            userId,
            error,
        })

        try {
            await recordAiConnectionUnavailable({
                deps: params.deps,
                requestId: params.processingRequestId,
                stage: 'auto_tagging',
                error,
            })
        } catch (recordError) {
            params.deps.services.backendSentry?.captureException(recordError, {
                context: 'auto-tagging:record-ai-connection-unavailable',
                extras: {
                    contentEntityId: params.contentEntityId,
                    userId,
                    processingRequestId: params.processingRequestId,
                },
            })
        }

        try {
            await markContentProcessingStageFailed({
                deps: params.deps,
                requestId: params.processingRequestId,
                stage: 'auto_tagging',
                error,
            })
        } catch (markError) {
            await captureBackendSentryException(markError, {
                context: 'auto-tagging:record-processing-failure',
                extras: {
                    contentEntityId: params.contentEntityId,
                    userId,
                    processingRequestId: params.processingRequestId,
                },
            })
            throw new Error(
                'Could not record auto-tagging processing failure',
                {
                    cause: markError,
                },
            )
        }

        return {
            appliedTagIds: [],
            errorMessage:
                error instanceof Error ? error.message : String(error),
        }
    }
}
