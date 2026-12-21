import { Effect } from 'effect'
import type {
    TranscriptSegment,
    FetchTranscriptInput,
    FetchTranscriptOutput,
} from '@app/common/features/youtube/types'
import type { TranscriptSegment as StorageTranscriptSegment } from '@app/common/features/transcript-display/types'
import type { YoutubeVideoLikeContentEntity } from '@app/common/features/page-interactions/types'
import { mapSharedContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import {
    extractPrimaryYoutubeVideoEntry,
    getYoutubePrimaryTranscriptMap,
    updatePrimaryYoutubeVideoEntry,
} from '@app/common/features/youtube/utils/media'
import {
    normalizeLocalizedTranscriptMap,
    selectPreferredLocalizedTranscriptValue,
} from '@app/common/features/youtube/utils/localized-metadata'
import { Logic } from '@app/common/features/core/logic/logic'
import { isDemoUserId } from '@app/common/features/demo-mode/types'
import { ReadOnlyDemoAccountError } from '@app/common/features/demo-mode/read-only-error'
import type {
    FunctionHandlerDeps,
    FunctionRequestContext,
} from '../../../functions/types'
import { reportYoutubeEnrichmentIssue } from '../utils/enrichment-error-reporting'
import { triggerIndexContentBestEffort } from '../../../functions/internal-invoke'

function normalizeLanguage(language: string): string {
    const normalized = language.trim().toLowerCase()
    return normalized.length > 0 ? normalized : 'en'
}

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

function toNonEmptyText(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null
    }

    const normalized = value.trim()
    return normalized.length > 0 ? normalized : null
}

function toRuntimeTranscript(
    transcript: StorageTranscriptSegment[],
): TranscriptSegment[] {
    const normalizedSegments: TranscriptSegment[] = []
    for (const segment of transcript) {
        const text = toNonEmptyText((segment as { text?: unknown }).text)
        if (!text) {
            continue
        }

        normalizedSegments.push({
            text,
            start: toNumber(
                (segment as { start?: unknown }).start ?? segment.offset,
            ),
            offset: toNumber((segment as { offset?: unknown }).offset),
            duration: toNumber((segment as { duration?: unknown }).duration),
        })
    }

    return normalizedSegments
}

function extractTranscriptFromYoutubeEntity(params: {
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined
    language: string
}): TranscriptSegment[] | null {
    const transcriptMap = normalizeLocalizedTranscriptMap(
        getYoutubePrimaryTranscriptMap(params.entity),
        {
            defaultLanguage: params.language,
        },
    )
    const selectedTranscript = selectPreferredLocalizedTranscriptValue(
        transcriptMap,
        params.language,
    )?.value

    if (!selectedTranscript) {
        return null
    }

    const transcript = toRuntimeTranscript(selectedTranscript)
    return transcript.length > 0 ? transcript : null
}

function hasNoCaptions(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): boolean {
    return (
        extractPrimaryYoutubeVideoEntry(entity)?.transcript_status ===
        'unavailable'
    )
}

function resolveSavedYoutubeEntityId(
    entity: YoutubeVideoLikeContentEntity & {
        contentEntityId?: string
    },
): string {
    if (
        typeof entity.contentEntityId === 'string' &&
        entity.contentEntityId.trim().length > 0
    ) {
        return entity.contentEntityId
    }
    return entity.id
}

function buildYoutubeSaveData(params: {
    contentEntityId: string
    videoId: string
}) {
    return {
        id: params.contentEntityId,
        type: 'youtube' as const,
        external_id: params.videoId,
        url: `https://www.youtube.com/watch?v=${params.videoId}`,
    }
}

function tryPromise<A>(tryFn: () => Promise<A>): Effect.Effect<A, unknown> {
    return Effect.tryPromise({
        try: tryFn,
        catch: (error) => error,
    })
}

function loadStoredYoutubeEntityEffect(params: {
    deps: FunctionHandlerDeps
    contentEntityId: string
}): Effect.Effect<YoutubeVideoLikeContentEntity | null, unknown> {
    return Effect.gen(function* () {
        const userId = params.deps.userId
        if (!userId) {
            return null
        }

        const [entity] = yield* tryPromise(() =>
            params.deps.storage.pageInteractions.getDirectContentEntitiesByIds(
                [params.contentEntityId],
                { user_id: userId, includeTags: true },
            ),
        )
        if (entity?.type !== 'youtube' && entity?.type !== 'youtubeShorts') {
            return null
        }
        return yield* tryPromise(() =>
            params.deps.youtubeTranscriptWorkflow.hydrateStoredTranscript(
                entity,
                params.deps,
            ),
        )
    })
}

type FetchYoutubeTranscriptDeps = {
    app: Omit<FunctionHandlerDeps, keyof FunctionRequestContext>
    getEdgeRuntimeWaitUntil: () => ((promise: Promise<unknown>) => void) | null
}

export class FetchYoutubeTranscriptLogic extends Logic<
    FetchYoutubeTranscriptDeps,
    Record<string, never>
> {
    constructor(deps: FetchYoutubeTranscriptDeps) {
        super({ deps, initialState: {} })
    }

    execute(
        payload: FetchTranscriptInput,
        request: FunctionRequestContext,
    ): Effect.Effect<FetchTranscriptOutput, unknown> {
        return Effect.gen({ self: this }, function* () {
            const deps = { ...this.deps.app, ...request }
            const { videoId, language } = payload
            if (!videoId) {
                return yield* Effect.fail(new Error('videoId is required'))
            }
            if (!language) {
                return yield* Effect.fail(new Error('language is required'))
            }

            const normalizedLanguage = normalizeLanguage(language)
            const userId = deps.userId
            if (!userId) {
                return yield* Effect.fail(new Error('Authentication required'))
            }

            const contentEntityId = yield* tryPromise(() =>
                mapSharedContentIdDeterministic({
                    type: 'youtube',
                    externalId: videoId,
                }),
            )
            // The usual caption path saves the video and the audio path can bill.
            // Only return a transcript already attached to this account's library.
            if (isDemoUserId(userId)) {
                if (payload.source === 'audio') {
                    return yield* Effect.fail(new ReadOnlyDemoAccountError())
                }
                const libraryId = yield* tryPromise(() =>
                    deps.storage.pageInteractions.getUserLibraryEntryIdForContentId(
                        {
                            userId,
                            contentEntityId,
                        },
                    ),
                )
                if (!libraryId) {
                    return yield* Effect.fail(new ReadOnlyDemoAccountError())
                }
                const entity = yield* loadStoredYoutubeEntityEffect({
                    deps,
                    contentEntityId,
                })
                const transcript = extractTranscriptFromYoutubeEntity({
                    entity,
                    language: normalizedLanguage,
                })
                if (!entity || !transcript) {
                    return yield* Effect.fail(new ReadOnlyDemoAccountError())
                }
                return {
                    entityId: contentEntityId,
                    entity,
                    transcript,
                    transcriptStatus: 'available' as const,
                    success: true,
                }
            }
            if (payload.source === 'audio') {
                return yield* this.transcribeAudioEffect({
                    deps,
                    videoId,
                    language: normalizedLanguage,
                    contentEntityId,
                    userId,
                })
            }
            // Rule W: saving the video to the user's library finishes even if the caller disconnects.
            return yield* Effect.gen(function* () {
                const saveResult = yield* tryPromise(() =>
                    deps.sharingRuntimeWorkflow.saveContentEntity(
                        {
                            data: buildYoutubeSaveData({
                                contentEntityId,
                                videoId,
                            }),
                            waitForFetch: true,
                        },
                        deps,
                    ),
                )
                const savedYoutubeEntity = yield* tryPromise(() =>
                    deps.youtubeTranscriptWorkflow.hydrateStoredTranscript(
                        saveResult.entity as YoutubeVideoLikeContentEntity & {
                            contentEntityId?: string
                        },
                        deps,
                    ),
                )
                const transcript = extractTranscriptFromYoutubeEntity({
                    entity: savedYoutubeEntity,
                    language: normalizedLanguage,
                })

                if (!transcript && hasNoCaptions(savedYoutubeEntity)) {
                    return {
                        entityId:
                            resolveSavedYoutubeEntityId(savedYoutubeEntity),
                        entity: savedYoutubeEntity,
                        transcript: [],
                        transcriptStatus: 'unavailable' as const,
                        success: true,
                    }
                }

                if (!transcript) {
                    return yield* Effect.fail(
                        new Error('Failed to fetch transcript'),
                    )
                }

                return {
                    entityId: resolveSavedYoutubeEntityId(savedYoutubeEntity),
                    entity: savedYoutubeEntity,
                    transcript,
                    transcriptStatus: 'available' as const,
                    success: true,
                }
            }).pipe(
                Effect.catch((error) =>
                    Effect.gen(function* () {
                        const recoveredYoutubeEntity =
                            yield* loadStoredYoutubeEntityEffect({
                                deps,
                                contentEntityId,
                            })
                        const recoveredTranscript =
                            extractTranscriptFromYoutubeEntity({
                                entity: recoveredYoutubeEntity,
                                language: normalizedLanguage,
                            })

                        if (recoveredYoutubeEntity && recoveredTranscript) {
                            reportYoutubeEnrichmentIssue({
                                backendSentry: deps.services.backendSentry,
                                error,
                                stage: 'fetch-transcript-save-recovery',
                                entityId: contentEntityId,
                                youtubeId: videoId,
                                userId,
                            })
                            return {
                                entityId: contentEntityId,
                                entity: recoveredYoutubeEntity,
                                transcript: recoveredTranscript,
                                transcriptStatus: 'available' as const,
                                success: true,
                            }
                        }

                        if (
                            error instanceof Error &&
                            (error.message.startsWith(
                                'Required media enrichment incomplete',
                            ) ||
                                error.message.startsWith(
                                    'Failed to resolve required enrichment',
                                ))
                        ) {
                            return yield* Effect.fail(
                                new Error('Failed to fetch transcript'),
                            )
                        }

                        return yield* Effect.fail(error)
                    }),
                ),
                Effect.uninterruptible,
            )
        })
    }

    /**
     * Generates the transcript of a saved video without captions from its
     * audio, charges the user, and stores it like a caption transcript.
     */
    private transcribeAudioEffect(params: {
        deps: FunctionHandlerDeps
        videoId: string
        language: string
        contentEntityId: string
        userId: string
    }): Effect.Effect<FetchTranscriptOutput, unknown> {
        return Effect.gen({ self: this }, function* () {
            const storedEntity = yield* loadStoredYoutubeEntityEffect({
                deps: params.deps,
                contentEntityId: params.contentEntityId,
            })
            if (!storedEntity) {
                return yield* Effect.fail(
                    new Error(
                        'Save the video before generating its transcript',
                    ),
                )
            }

            const storedTranscript = extractTranscriptFromYoutubeEntity({
                entity: storedEntity,
                language: params.language,
            })
            if (storedTranscript) {
                return {
                    entityId: params.contentEntityId,
                    entity: storedEntity,
                    transcript: storedTranscript,
                    transcriptStatus: 'available' as const,
                    success: true,
                }
            }

            // Rule W: audio transcription charges the user and stores the transcript, so it finishes even if the caller disconnects.
            return yield* Effect.gen({ self: this }, function* () {
                const transcriptMap = yield* tryPromise(() =>
                    params.deps.youtubeTranscriptWorkflow.transcribeAudio(
                        {
                            youtubeId: params.videoId,
                            billingUserId: params.userId,
                        },
                        params.deps,
                    ),
                )
                const media = updatePrimaryYoutubeVideoEntry(
                    storedEntity,
                    (currentVideo) => ({
                        type: 'video',
                        ...currentVideo,
                        transcript: transcriptMap,
                        transcript_status: 'available',
                    }),
                )
                yield* tryPromise(() =>
                    params.deps.storage.pageInteractions.patchContentEntityMetadata(
                        {
                            contentEntityId: params.contentEntityId,
                            patch: { media } as Record<string, unknown>,
                        },
                    ),
                )
                const entity: YoutubeVideoLikeContentEntity = {
                    ...storedEntity,
                    media,
                }

                // Re-index so search finds the new transcript; the caller does not wait.
                const indexing = triggerIndexContentBestEffort(
                    params.deps,
                    {
                        entity_id: params.contentEntityId,
                        type: storedEntity.type,
                        user_id: params.userId,
                        wait_for_indexing_fanout: false,
                    },
                    'fetch-youtube-transcript:audio:index-content',
                )
                const waitUntil = this.deps.getEdgeRuntimeWaitUntil()
                if (waitUntil) {
                    waitUntil(indexing)
                } else {
                    void indexing
                }

                return {
                    entityId: params.contentEntityId,
                    entity,
                    transcript:
                        extractTranscriptFromYoutubeEntity({
                            entity,
                            language: params.language,
                        }) ?? [],
                    transcriptStatus: 'available' as const,
                    success: true,
                }
            }).pipe(Effect.uninterruptible)
        })
    }
}
