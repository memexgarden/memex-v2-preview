import type {
    EnrichContentInput,
    EnrichContentOutput,
} from '@app/common/features/cloud-functions/services/types'
import type {
    ContentEntity,
    SelectorEntity,
} from '@app/common/features/page-interactions/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { hydrateUnloadedTranscripts } from '../../../utils/hydrate-content-entity-bodies'
import { getContentEntityById } from '../utils/get-content-entity-by-id'
import { getPreferredNumber } from '../utils/get-preferred-number'
import { getPreferredString } from '../utils/get-preferred-string'
import type {
    EnrichContentInvocation,
    SaveContentEnrichmentInput,
} from '../types'
import { resolveMediaRangeTextFromYoutubeEntity } from '../utils/media-range-selector-text'

import { waitForContentEntityVisibility } from '../utils/wait-for-content-entity-visibility'

type RecoverableEnrichContentOutput = EnrichContentOutput & {
    recoverableError?: {
        stage: string
        message: string
    }
}

function getRecoverableEnrichmentError(
    result: EnrichContentOutput,
): RecoverableEnrichContentOutput['recoverableError'] | null {
    const recoverableError = (result as RecoverableEnrichContentOutput)
        .recoverableError
    if (
        !recoverableError ||
        typeof recoverableError !== 'object' ||
        typeof recoverableError.message !== 'string' ||
        recoverableError.message.trim().length === 0
    ) {
        return null
    }

    return {
        stage:
            typeof recoverableError.stage === 'string' &&
            recoverableError.stage.trim().length > 0
                ? recoverableError.stage
                : 'enrichment',
        message: recoverableError.message.trim(),
    }
}

type SaveContentEnrichmentDeps = {
    logger: FunctionHandlerDeps['services']['logger']
    storage: Pick<
        FunctionHandlerDeps['storage'],
        'contentBodies' | 'pageInteractions'
    >
    markStageRunning: (input: { requestId?: string }) => Promise<void>
    markStageCompleted: (input: {
        requestId?: string
        contentEntityId: string
        contentType: string
        resultPatch: Record<string, unknown>
        preserveCurrentStage: boolean
    }) => Promise<void>
    markStageFailedAndContinue: (input: {
        requestId?: string
        error: Error
        resultPatch: Record<string, unknown>
    }) => Promise<void>
    patchResult: (input: {
        requestId: string
        resultPatch: Record<string, unknown>
    }) => Promise<void>
    failCurrentStage: (input: {
        requestId?: string
        error: unknown
    }) => Promise<void>
    isPendingError: (error: unknown) => boolean
    needsRequiredMediaEnrichment: (
        entity: Partial<ContentEntity>,
        options?: { allowUnavailableTranscripts?: boolean },
    ) => boolean
}

export class SaveContentEnrichmentLogic {
    constructor(private readonly deps: SaveContentEnrichmentDeps) {}

    async invokeEnrichContentFunction(
        params: SaveContentEnrichmentInput & {
            invokeEnrichment: EnrichContentInvocation
        },
    ): Promise<EnrichContentOutput | null> {
        const payload: EnrichContentInput = {
            entity_id: params.contentEntityId,
            type: params.contentType,
            reason: params.reason,
            waitForEnrichment: params.waitForEnrichment,
            waitForIndexing: params.waitForIndexing,
            deferIndexing: params.deferIndexing,
            skipMediaTranscription: params.skipMediaTranscription,
            skipBilling: params.skipBilling,
            provider: params.provider,
            processingRequestId: params.processingRequestId,
            takeId: params.takeId,
        }
        const maxAttempts = Math.max(
            1,
            Math.floor(
                params.maxAttempts ?? (params.reason === 'insert' ? 3 : 1),
            ),
        )

        await waitForContentEntityVisibility({
            deps: this.deps,
            contentEntityId: params.contentEntityId,
        })

        await this.deps.markStageRunning({
            requestId: params.processingRequestId,
        })

        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            try {
                const result = await params.invokeEnrichment(payload)
                if (!result) {
                    throw new Error(
                        `enrich-content invocation returned no result for content entity ${params.contentEntityId}`,
                    )
                }
                const recoverableError = getRecoverableEnrichmentError(result)
                const resultPatch = {
                    enrichment: recoverableError
                        ? {
                              success: false,
                              updated: result.updated,
                              message: recoverableError.message,
                              failedStage: recoverableError.stage,
                              recoverable: true,
                          }
                        : {
                              success: result.success,
                              updated: result.updated,
                              message: result.message,
                          },
                }
                if (recoverableError) {
                    await this.deps.markStageFailedAndContinue({
                        requestId: params.processingRequestId,
                        error: new Error(recoverableError.message),
                        resultPatch,
                    })
                } else if (params.deferProcessingStageCompletion) {
                    if (params.processingRequestId) {
                        await this.deps.patchResult({
                            requestId: params.processingRequestId,
                            resultPatch,
                        })
                    }
                } else {
                    await this.deps.markStageCompleted({
                        requestId: params.processingRequestId,
                        contentEntityId: params.contentEntityId,
                        contentType: params.contentType,
                        resultPatch,
                        preserveCurrentStage: params.waitForIndexing === true,
                    })
                }
                return result
            } catch (error) {
                const isFinalAttempt = attempt >= maxAttempts
                if (isFinalAttempt) {
                    if (!this.deps.isPendingError(error)) {
                        await this.deps.failCurrentStage({
                            requestId: params.processingRequestId,
                            error,
                        })
                    }
                    if (params.bestEffort) {
                        this.deps.logger.warn(
                            'enrich-content invocation failed',
                            {
                                contentEntityId: params.contentEntityId,
                                contentType: params.contentType,
                                reason: params.reason,
                                attempt,
                                maxAttempts,
                                error:
                                    error instanceof Error
                                        ? error.message
                                        : String(error),
                            },
                        )
                        return null
                    }
                    throw (
                        error ??
                        new Error(
                            `enrich-content invocation failed for content entity ${params.contentEntityId}`,
                        )
                    )
                }

                await new Promise((resolve) =>
                    setTimeout(resolve, 100 * attempt),
                )
            }
        }

        return null
    }

    async ensureContentEntityRequiredEnrichment(params: {
        invokeEnrichment: EnrichContentInvocation
        entity: ContentEntity
        allowUnavailableTranscripts?: boolean
    }): Promise<ContentEntity> {
        const readinessOptions = {
            allowUnavailableTranscripts: params.allowUnavailableTranscripts,
        }
        if (
            !this.deps.needsRequiredMediaEnrichment(
                params.entity,
                readinessOptions,
            )
        ) {
            return params.entity
        }

        const contentEntityId =
            ('contentEntityId' in params.entity &&
                typeof params.entity.contentEntityId === 'string' &&
                params.entity.contentEntityId.trim().length > 0 &&
                params.entity.contentEntityId) ||
            params.entity.id

        const enrichResult = await this.invokeEnrichContentFunction({
            invokeEnrichment: params.invokeEnrichment,
            contentEntityId,
            contentType: params.entity.type,
            reason: 'update',
            waitForEnrichment: true,
        })

        if (!enrichResult?.entity) {
            throw new Error(
                `Failed to resolve required enrichment for content entity ${contentEntityId}`,
            )
        }

        // The enriched media replaces the loaded media, so its stored
        // transcripts are loaded too.
        const enrichedEntity = {
            ...params.entity,
            ...(await hydrateUnloadedTranscripts(
                this.deps.storage.contentBodies,
                enrichResult.entity,
            )),
            id: params.entity.id,
            ...('contentEntityId' in params.entity ? { contentEntityId } : {}),
        } as ContentEntity

        if (
            this.deps.needsRequiredMediaEnrichment(
                enrichedEntity,
                readinessOptions,
            )
        ) {
            throw new Error(
                `Required image or video analysis is incomplete for content entity ${contentEntityId}`,
            )
        }

        return enrichedEntity
    }

    async hydrateMediaRangeSelectorForSave(params: {
        invokeEnrichment: EnrichContentInvocation
        userId: string
        selector: Partial<SelectorEntity> & {
            type: 'selector'
            selector_type: 'media_range'
        }
    }): Promise<Partial<SelectorEntity>> {
        const startTime = getPreferredNumber(params.selector.start_time) ?? null
        const endTime = getPreferredNumber(params.selector.end_time) ?? null
        const existingText = getPreferredString(params.selector.text)

        const targetEntity =
            typeof params.selector.target_id === 'string'
                ? await getContentEntityById({
                      deps: this.deps,
                      userId: params.userId,
                      contentEntityId: params.selector.target_id,
                  })
                : null
        const hydratedTargetEntity =
            (targetEntity?.type === 'youtube' ||
                targetEntity?.type === 'youtubeShorts') &&
            existingText == null &&
            this.deps.needsRequiredMediaEnrichment(targetEntity)
                ? await this.ensureContentEntityRequiredEnrichment({
                      invokeEnrichment: params.invokeEnrichment,
                      entity: targetEntity,
                  })
                : targetEntity
        const transcriptText =
            hydratedTargetEntity?.type === 'youtube' ||
            hydratedTargetEntity?.type === 'youtubeShorts'
                ? resolveMediaRangeTextFromYoutubeEntity({
                      entity: {
                          ...hydratedTargetEntity,
                          ...(await this.deps.storage.contentBodies.hydrateBodies(
                              { media: hydratedTargetEntity.media },
                              { transcripts: true },
                          )),
                      },
                      startTime,
                      endTime,
                  })
                : null
        const nextText = transcriptText ?? existingText

        return nextText != null
            ? {
                  ...params.selector,
                  text: nextText,
              }
            : params.selector
    }
}
