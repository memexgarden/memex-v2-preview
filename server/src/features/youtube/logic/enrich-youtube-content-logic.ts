import { Logic } from '@app/common/features/core/logic/logic'
import type {
    EnrichYoutubeContentPorts,
    FunctionHandlerDeps,
    FunctionRequestContext,
} from '../../../functions/types'
import type { EnrichYoutubeContentInput } from '../types'
import type {
    VideoMediaEntry,
    YoutubeContentEntity,
    YoutubeVideoContentType,
    YoutubeVideoLikeContentEntity,
} from '@app/common/features/page-interactions/types'
import type { TranscriptSegment as StorageTranscriptSegment } from '@app/common/features/transcript-display/types'
import type {
    TranscriptSegment,
    YoutubeVideoInfo,
} from '@app/common/features/youtube/types'
import {
    extractPrimaryYoutubeVideoEntry,
    getYoutubePrimarySummaryMap,
    getYoutubePrimaryTranscriptMap,
    updatePrimaryYoutubeVideoEntry,
} from '@app/common/features/youtube/utils/media'
import {
    normalizeLocalizedSummaryMap,
    normalizeLocalizedTranscriptMap,
    selectPreferredLocalizedValue,
    selectPreferredLocalizedTranscriptValue,
} from '@app/common/features/youtube/utils/localized-metadata'
import {
    buildYoutubeFallbackSummary,
    hasYoutubeSummaryKey,
    hasYoutubeTranscriptKey,
    isYoutubeNoSpeechTranscript,
} from '../utils/get-transcript-data'
import { getErrorMessage } from '../../../functions/utils/error-message'
import { ensureYoutubeChannelSaved } from './ensure-youtube-channel-saved'
import { reportYoutubeEnrichmentIssue } from '../utils/enrichment-error-reporting'
import {
    createDeferredEnrichContentResult,
    type EnrichContentResult,
    type RecoverableEnrichContentOutput,
} from '../../../functions/utils/deferred-enrichment'

type EnrichYoutubeContentOutput = RecoverableEnrichContentOutput
const ENRICHMENT_DONE_STATUS = 'enrichment-done'

function toNumber(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) {
            return parsed
        }
    }
    return 0
}

function toYoutubeMetadata(metadata: unknown): Partial<YoutubeContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<YoutubeContentEntity>
}

async function updateYoutubeEntityMetadata(params: {
    deps: FunctionHandlerDeps
    entityId: string
    youtubeId: string
    contentType?: YoutubeVideoContentType
    baseMetadata: Partial<YoutubeVideoLikeContentEntity>
    updates: Partial<YoutubeVideoLikeContentEntity>
    markDone?: boolean
}): Promise<void> {
    const metadataPatch: Partial<YoutubeVideoLikeContentEntity> = {
        ...params.updates,
    }

    if (Object.keys(metadataPatch).length === 0 && params.markDone === false) {
        return
    }

    try {
        if (Object.keys(metadataPatch).length > 0) {
            await params.deps.storage.pageInteractions.patchContentEntityMetadata(
                {
                    contentEntityId: params.entityId,
                    patch: metadataPatch as Record<string, unknown>,
                },
            )
        }
        if (params.markDone !== false) {
            await params.deps.storage.pageInteractions.setContentEntityMetadataStatus(
                {
                    contentEntityId: params.entityId,
                    status: ENRICHMENT_DONE_STATUS,
                },
            )
        }
    } catch (error) {
        if (
            !(error instanceof Error) ||
            !error.message.includes(
                `Content entity not found for id ${params.entityId}`,
            )
        ) {
            throw error
        }

        const baseMetadata = { ...params.baseMetadata }
        delete (baseMetadata as Record<string, unknown>).status
        const restoredMetadata = {
            ...baseMetadata,
            ...params.updates,
        }

        await params.deps.storage.youtube.upsertVideoContentEntity({
            id: params.entityId,
            type: params.contentType ?? 'youtube',
            externalId: params.youtubeId,
            metadata: restoredMetadata as Record<string, unknown>,
            ...(params.markDone !== false
                ? { lifecycleStatus: ENRICHMENT_DONE_STATUS }
                : {}),
        })
    }
}

function toRuntimeTranscript(
    transcript: StorageTranscriptSegment[],
): TranscriptSegment[] {
    return transcript
        .map((segment) => ({
            text: segment.text,
            start: toNumber(
                (segment as { start?: unknown }).start ?? segment.offset,
            ),
            offset: toNumber(segment.offset),
            duration: toNumber(segment.duration),
        }))
        .filter((segment) => segment.text.trim().length > 0)
}

function hasAnyTranscriptSegments(
    transcript: ReturnType<typeof getYoutubePrimaryTranscriptMap>,
): boolean {
    const transcriptMap = normalizeLocalizedTranscriptMap(transcript, {
        defaultLanguage: 'en',
    })

    return Object.values(transcriptMap).some(
        (segments) => Array.isArray(segments) && segments.length > 0,
    )
}

function hasAnySummaryText(
    summary: ReturnType<typeof getYoutubePrimarySummaryMap>,
): boolean {
    const summaryMap = normalizeLocalizedSummaryMap(summary, {
        defaultLanguage: 'en',
    })

    return Object.values(summaryMap).some((value) => value.trim().length > 0)
}

async function persistYoutubeMetadataUpdates(params: {
    deps: FunctionHandlerDeps
    entityId: string
    youtubeId: string
    contentType?: YoutubeVideoContentType
    baseMetadata: Partial<YoutubeVideoLikeContentEntity>
    pendingUpdates: Partial<YoutubeVideoLikeContentEntity>
    markDone?: boolean
}): Promise<boolean> {
    if (Object.keys(params.pendingUpdates).length === 0) {
        return false
    }

    await updateYoutubeEntityMetadata({
        deps: params.deps,
        entityId: params.entityId,
        youtubeId: params.youtubeId,
        contentType: params.contentType,
        baseMetadata: params.baseMetadata,
        updates: params.pendingUpdates,
        markDone: params.markDone,
    })

    return true
}

function hasMissingYoutubeThumbnailDescription(
    metadata: Partial<YoutubeContentEntity>,
): boolean {
    const thumbnail = extractPrimaryYoutubeVideoEntry(metadata)?.thumbnail
    return Boolean(
        thumbnail?.original_url?.trim() &&
        thumbnail.asset_id?.trim() &&
        !thumbnail.description?.trim().length,
    )
}

async function analyzeYoutubeThumbnail(params: {
    deps: FunctionHandlerDeps
    entityId: string
    youtubeId: string
    metadata: Partial<YoutubeContentEntity>
}): Promise<{
    media: YoutubeContentEntity['media'] | undefined
    updated: boolean
    error?: string
}> {
    const thumbnail = extractPrimaryYoutubeVideoEntry(
        params.metadata,
    )?.thumbnail
    if (
        !params.deps.services.openRouter ||
        !thumbnail?.original_url?.trim() ||
        thumbnail.description?.trim().length
    ) {
        return {
            media: params.metadata.media,
            updated: false,
        }
    }

    try {
        const description =
            await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
                {
                    sourceUrl: thumbnail.original_url,
                },
            )
        if (!description) {
            return {
                media: params.metadata.media,
                updated: false,
            }
        }

        return {
            media: updatePrimaryYoutubeVideoEntry(
                params.metadata,
                (currentVideo) => ({
                    type: 'video',
                    ...currentVideo,
                    thumbnail: {
                        type: 'image',
                        ...currentVideo?.thumbnail,
                        description,
                    },
                }),
            ),
            updated: true,
        }
    } catch (error) {
        reportYoutubeEnrichmentIssue({
            backendSentry: params.deps.services.backendSentry,
            error,
            stage: 'analyze-thumbnail',
            entityId: params.entityId,
            youtubeId: params.youtubeId,
            userId: params.deps.userId,
        })
        return {
            media: params.metadata.media,
            updated: false,
            error: `Failed to analyze YouTube thumbnail: ${await getErrorMessage(error)}`,
        }
    }
}

function mergeYoutubeCompletionMetadata(params: {
    baseMetadata: Partial<YoutubeContentEntity>
    overlayMetadata: Partial<YoutubeContentEntity>
}): Partial<YoutubeContentEntity> {
    const mergedMetadata: Partial<YoutubeContentEntity> = {
        ...params.baseMetadata,
        ...params.overlayMetadata,
    }
    const baseVideo = extractPrimaryYoutubeVideoEntry(params.baseMetadata)
    const overlayVideo = extractPrimaryYoutubeVideoEntry(params.overlayMetadata)

    if (!baseVideo && !overlayVideo) {
        return mergedMetadata
    }

    return {
        ...mergedMetadata,
        media: updatePrimaryYoutubeVideoEntry(
            {
                ...params.baseMetadata,
                media:
                    params.baseMetadata.media ?? params.overlayMetadata.media,
            },
            (currentVideo) => ({
                type: 'video',
                ...currentVideo,
                ...overlayVideo,
                thumbnail:
                    currentVideo?.thumbnail != null ||
                    overlayVideo?.thumbnail != null
                        ? {
                              type: 'image',
                              ...(currentVideo?.thumbnail ?? {}),
                              ...(overlayVideo?.thumbnail ?? {}),
                          }
                        : undefined,
                transcript:
                    currentVideo?.transcript || overlayVideo?.transcript
                        ? {
                              ...(currentVideo?.transcript ?? {}),
                              ...(overlayVideo?.transcript ?? {}),
                          }
                        : undefined,
                summary: currentVideo?.summary ?? overlayVideo?.summary,
                summary_data:
                    currentVideo?.summary_data ?? overlayVideo?.summary_data,
            }),
        ),
    }
}

async function executeEnrichYoutubeContent({
    payload,
    deps,
    ports,
}: {
    payload: EnrichYoutubeContentInput
    deps: FunctionHandlerDeps
    ports: EnrichYoutubeContentPorts
}): Promise<EnrichContentResult> {
    const entityId = payload.entity_id?.trim()

    try {
        if (!entityId) {
            return {
                success: true,
                updated: false,
                message: 'No-op: missing entity_id',
            }
        }

        const row = await deps.storage.youtube.getContentEntity(entityId)

        if (
            !row ||
            (row.type !== 'youtube' && row.type !== 'youtubeShorts') ||
            !row.external_id?.trim()
        ) {
            return {
                success: true,
                updated: false,
                message: 'No-op: YouTube entity not found',
            }
        }
        const youtubeId = row.external_id
        const rowContentType: YoutubeVideoContentType =
            row.type === 'youtubeShorts' ? 'youtubeShorts' : 'youtube'

        // The stored transcript is needed to decide what is missing and to
        // write the summary.
        const existingMetadata =
            await deps.youtubeTranscriptWorkflow.hydrateStoredTranscript(
                toYoutubeMetadata(row.metadata),
                deps,
            )
        const transcriptMissing = !hasYoutubeTranscriptKey(existingMetadata)
        const summaryMissing = !hasYoutubeSummaryKey(existingMetadata)
        const thumbnailDescriptionMissing =
            hasMissingYoutubeThumbnailDescription(existingMetadata)
        const hasDoneStatus = row.lifecycle_status === ENRICHMENT_DONE_STATUS

        if (
            !transcriptMissing &&
            !summaryMissing &&
            !thumbnailDescriptionMissing
        ) {
            const channelSavedUpdated = await ensureYoutubeChannelSaved({
                deps,
                metadata: existingMetadata,
            })
            if (!hasDoneStatus) {
                await updateYoutubeEntityMetadata({
                    deps,
                    entityId: row.id,
                    youtubeId,
                    contentType: rowContentType,
                    baseMetadata: existingMetadata,
                    updates: {},
                })
            }
            await deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
                {
                    entityId: row.id,
                },
            )
            return {
                success: true,
                updated: channelSavedUpdated,
                message: 'No-op: youtube already enriched',
                ...(payload.waitForEnrichment
                    ? {
                          entity: {
                              ...existingMetadata,
                              id: row.id,
                              type: rowContentType,
                              external_id: row.external_id,
                          } as YoutubeVideoLikeContentEntity,
                      }
                    : {}),
            }
        }

        const transcriptData = transcriptMissing
            ? await deps.youtubeTranscriptWorkflow.getCaptions(
                  {
                      youtubeId,
                      language: 'en',
                      currentEntity: {
                          ...existingMetadata,
                          id: row.id,
                      },
                  },
                  deps,
              )
            : {
                  media: existingMetadata.media,
              }

        const transcriptMetadataUpdates: Partial<YoutubeContentEntity> =
            hasYoutubeTranscriptKey(transcriptData)
                ? { media: transcriptData.media }
                : {}
        const awaitedMetadata: Partial<YoutubeContentEntity> = {
            ...existingMetadata,
            ...transcriptMetadataUpdates,
        }
        const transcriptUpdated =
            transcriptMissing &&
            hasAnyTranscriptSegments(
                getYoutubePrimaryTranscriptMap(transcriptData),
            )
        const requiredStatePromise = (async () => {
            const initialVideoInfo = await deps.services.youtubeTranscripts
                .fetchVideoInfo(youtubeId)
                .catch((error) => {
                    deps.services.logger.error(
                        'Failed to fetch YouTube video metadata before channel save',
                        { error },
                    )
                    reportYoutubeEnrichmentIssue({
                        backendSentry: deps.services.backendSentry,
                        error,
                        stage: 'fetch-video-info',
                        entityId: row.id,
                        youtubeId,
                        userId: deps.userId,
                    })
                    return undefined
                })
            const metadataData = await deps.youtubeTranscriptWorkflow
                .getMetadata(
                    deps,
                    youtubeId,
                    {
                        ...awaitedMetadata,
                        id: row.id,
                    },
                    {
                        ...(initialVideoInfo !== undefined
                            ? { initialVideoInfo }
                            : {}),
                        persistAssets: true,
                    },
                )
                .catch((error) => {
                    deps.services.logger.error(
                        'YouTube post-processing could not hydrate metadata/transcript',
                        { error },
                    )
                    reportYoutubeEnrichmentIssue({
                        backendSentry: deps.services.backendSentry,
                        error,
                        stage: 'hydrate-transcript-metadata',
                        entityId: row.id,
                        youtubeId,
                        userId: deps.userId,
                    })
                    return {} as Partial<YoutubeContentEntity>
                })
            const thumbnailAnalysis = await analyzeYoutubeThumbnail({
                deps,
                entityId: row.id,
                youtubeId,
                metadata: {
                    ...awaitedMetadata,
                    ...metadataData,
                },
            })
            const metadataWithThumbnailAnalysis: Partial<YoutubeContentEntity> =
                {
                    ...metadataData,
                    ...(thumbnailAnalysis.updated
                        ? { media: thumbnailAnalysis.media }
                        : {}),
                }
            await ensureYoutubeChannelSaved({
                deps,
                metadata: {
                    ...awaitedMetadata,
                    ...metadataData,
                },
                videoInfo: initialVideoInfo ?? null,
            })
            const mergedRequiredMetadata = mergeYoutubeCompletionMetadata({
                baseMetadata: awaitedMetadata,
                overlayMetadata: metadataWithThumbnailAnalysis,
            })

            let metadataUpdated = await persistYoutubeMetadataUpdates({
                deps,
                entityId: row.id,
                youtubeId,
                contentType: rowContentType,
                baseMetadata: mergedRequiredMetadata,
                pendingUpdates: {
                    ...mergedRequiredMetadata,
                    ...transcriptMetadataUpdates,
                },
                markDone: true,
            })

            if (!metadataUpdated && !hasDoneStatus) {
                await updateYoutubeEntityMetadata({
                    deps,
                    entityId: row.id,
                    youtubeId,
                    contentType: rowContentType,
                    baseMetadata: existingMetadata,
                    updates: {},
                })
                metadataUpdated = true
            }

            await deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
                {
                    entityId: row.id,
                },
            )

            return {
                metadataData,
                mergedRequiredMetadata,
                thumbnailUpdated: thumbnailAnalysis.updated,
                thumbnailError: thumbnailAnalysis.error,
                metadataUpdated,
            }
        })()
        const completionStatePromise = requiredStatePromise.then(
            async (state) => ({
                ...state,
                channelSavedUpdated: await ensureYoutubeChannelSaved({
                    deps,
                    metadata: state.mergedRequiredMetadata,
                }),
            }),
        )

        const requiredPromise =
            (async (): Promise<EnrichYoutubeContentOutput> => {
                const {
                    mergedRequiredMetadata,
                    thumbnailUpdated,
                    thumbnailError,
                    metadataUpdated,
                    channelSavedUpdated,
                } = await completionStatePromise
                const requiredUpdated =
                    transcriptUpdated ||
                    thumbnailUpdated ||
                    metadataUpdated ||
                    channelSavedUpdated

                return {
                    success: true,
                    updated: requiredUpdated,
                    message:
                        thumbnailError ??
                        (!requiredUpdated && transcriptMissing
                            ? 'No-op: transcript unavailable'
                            : undefined),
                    ...(thumbnailError
                        ? {
                              recoverableError: {
                                  stage: 'youtube-thumbnail-analysis',
                                  message: thumbnailError,
                              },
                          }
                        : {}),
                    ...(payload.waitForEnrichment
                        ? {
                              entity: {
                                  ...awaitedMetadata,
                                  ...mergedRequiredMetadata,
                                  status: ENRICHMENT_DONE_STATUS,
                                  id: row.id,
                                  type: rowContentType,
                                  external_id: row.external_id,
                              } as YoutubeVideoLikeContentEntity,
                          }
                        : {}),
                }
            })()

        const backgroundPromise =
            (async (): Promise<EnrichYoutubeContentOutput> => {
                const {
                    metadataData,
                    mergedRequiredMetadata,
                    thumbnailUpdated,
                    metadataUpdated,
                    channelSavedUpdated,
                } = await completionStatePromise
                const transcriptMap = normalizeLocalizedTranscriptMap(
                    getYoutubePrimaryTranscriptMap(awaitedMetadata),
                    {
                        defaultLanguage: 'en',
                    },
                )
                const summaryMap = normalizeLocalizedSummaryMap(
                    getYoutubePrimarySummaryMap(existingMetadata),
                    {
                        defaultLanguage: 'en',
                    },
                )
                const selectedTranscript =
                    selectPreferredLocalizedTranscriptValue(transcriptMap, 'en')
                const resolvedDescription =
                    metadataData.description ?? awaitedMetadata.description
                const resolvedTitle =
                    metadataData.title ?? awaitedMetadata.title
                let summaryUpdated = false
                const fallbackSummary = buildYoutubeFallbackSummary({
                    description: resolvedDescription,
                    title: resolvedTitle,
                })

                if (!summaryMap.en && !selectedTranscript && fallbackSummary) {
                    summaryMap.en = fallbackSummary
                    summaryUpdated = true
                }

                if (
                    selectedTranscript &&
                    !summaryMap[selectedTranscript.language]
                ) {
                    if (isYoutubeNoSpeechTranscript(selectedTranscript.value)) {
                        if (fallbackSummary) {
                            summaryMap[selectedTranscript.language] =
                                fallbackSummary
                            summaryUpdated = true
                        }
                    } else {
                        try {
                            const { summary } =
                                await deps.youtubeTranscriptWorkflow.summarizeTranscript(
                                    {
                                        transcript: toRuntimeTranscript(
                                            selectedTranscript.value,
                                        ),
                                        description: resolvedDescription,
                                        entityId: row.id,
                                        youtubeId,
                                        userId: deps.userId,
                                        onSummaryError: (error) =>
                                            ports.recordSummaryAiConnectionUnavailable(
                                                {
                                                    deps,
                                                    requestId:
                                                        payload.processingRequestId,
                                                    contentEntityId: row.id,
                                                    error,
                                                },
                                            ),
                                    },
                                    deps,
                                )
                            if (summary?.trim().length) {
                                summaryMap[selectedTranscript.language] =
                                    summary
                                summaryUpdated = true
                            }
                        } catch (summaryError) {
                            deps.services.logger.error(
                                'YouTube post-processing could not generate summary',
                                { error: summaryError },
                            )
                            reportYoutubeEnrichmentIssue({
                                backendSentry: deps.services.backendSentry,
                                error: summaryError,
                                stage: 'generate-summary',
                                entityId: row.id,
                                youtubeId,
                                userId: deps.userId,
                            })
                        }
                    }
                }

                const summaryMedia =
                    Object.keys(summaryMap).length > 0
                        ? updatePrimaryYoutubeVideoEntry(
                              mergedRequiredMetadata,
                              (currentVideo) => ({
                                  type: 'video',
                                  ...currentVideo,
                                  summary: summaryMap,
                              }),
                          )
                        : mergedRequiredMetadata.media

                if (summaryUpdated) {
                    await persistYoutubeMetadataUpdates({
                        deps,
                        entityId: row.id,
                        youtubeId,
                        contentType: rowContentType,
                        baseMetadata: {
                            ...mergedRequiredMetadata,
                            ...(summaryMedia ? { media: summaryMedia } : {}),
                        },
                        pendingUpdates: summaryMedia
                            ? { media: summaryMedia }
                            : {},
                        markDone: false,
                    })
                }

                return {
                    success: true,
                    updated:
                        transcriptUpdated ||
                        summaryUpdated ||
                        thumbnailUpdated ||
                        metadataUpdated ||
                        channelSavedUpdated,
                    message:
                        !transcriptUpdated &&
                        !summaryUpdated &&
                        !thumbnailUpdated &&
                        !metadataUpdated &&
                        !channelSavedUpdated
                            ? 'No-op: no YouTube post-processing changes'
                            : undefined,
                    ...(payload.waitForEnrichment
                        ? {
                              entity: {
                                  ...awaitedMetadata,
                                  ...mergedRequiredMetadata,
                                  ...(summaryMedia
                                      ? { media: summaryMedia }
                                      : {}),
                                  status: ENRICHMENT_DONE_STATUS,
                                  id: row.id,
                                  type: rowContentType,
                                  external_id: row.external_id,
                              } as YoutubeVideoLikeContentEntity,
                          }
                        : {}),
                }
            })()

        if (!payload.waitForEnrichment) {
            const [, result] = await Promise.all([
                requiredPromise,
                backgroundPromise,
            ])
            return result
        }

        return createDeferredEnrichContentResult({
            requiredResult: requiredPromise,
            backgroundResult: backgroundPromise,
        })
    } catch (error) {
        reportYoutubeEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            stage: 'enrich-youtube-content',
            entityId,
            userId: deps.userId,
        })

        if (entityId) {
            await deps.pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure(
                {
                    entityId,
                    failureCode: 'youtube-enrich-failed',
                    failureMessage: await getErrorMessage(error),
                },
            )
        }

        throw error
    }
}

type EnrichYoutubeContentDeps = Omit<
    FunctionHandlerDeps,
    keyof FunctionRequestContext
> & { ports: EnrichYoutubeContentPorts }

export class EnrichYoutubeContentLogic extends Logic<
    EnrichYoutubeContentDeps,
    Record<string, never>
> {
    constructor(deps: EnrichYoutubeContentDeps) {
        super({ deps, initialState: {} })
    }

    execute(
        payload: EnrichYoutubeContentInput,
        request: FunctionRequestContext,
    ): ReturnType<typeof executeEnrichYoutubeContent> {
        const { ports, ...appDeps } = this.deps
        return executeEnrichYoutubeContent({
            payload,
            deps: { ...appDeps, ...request },
            ports,
        })
    }
}
