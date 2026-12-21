import { Logic } from '@app/common/features/core/logic/logic'
import type {
    FunctionHandlerDeps,
    YoutubeTranscriptDataPorts,
} from '../../../functions/types'
import { clusterTranscript } from '@app/common/features/youtube/utils/cluster-transcript'
import { SaveInsufficientCreditsError } from '@app/common/features/entitlements/save-insufficient-credits-error'
import type {
    VideoMediaEntry,
    YoutubeContentEntity,
    YoutubeVideoLikeContentEntity,
} from '@app/common/features/page-interactions/types'
import type {
    TranscriptSegment as YoutubeTranscriptSegment,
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
    selectPreferredLocalizedTranscriptValue,
} from '@app/common/features/youtube/utils/localized-metadata'
import { reportYoutubeEnrichmentIssue } from '../utils/enrichment-error-reporting'
import {
    normalizeLanguage,
    normalizeNumericValue,
    normalizeNonEmptyString,
    getYoutubeThumbnailAssetId,
    getYoutubeThumbnailAssetPath,
    getPreferredString,
    getPreferredNumber,
    getPreferredMediaEntries,
    withYoutubeTranscript,
    withYoutubeSummary,
    buildYoutubeMediaEntries,
    buildYoutubeNoSpeechTranscriptSegments,
    isYoutubeNoSpeechTranscript,
    buildYoutubeFallbackSummary,
    mapYoutubeCloudflareTranscript,
    normalizePublishedAt,
    getYoutubeChannelAvatarAssetPath,
    toStoredTranscriptSegments,
    normalizeStoredYoutubeEntity,
    hasCoreYoutubeMetadataForEnrichment,
    type YoutubeChannelInfoResult,
    pickLargestYoutubeVideoImage,
    getYoutubeAudioTranscriptionBilling,
    getYoutubeVideoDurationMs,
} from '../utils/get-transcript-data'

type YoutubeTranscriptDataDeps = Pick<
    FunctionHandlerDeps,
    | 'db'
    | 'services'
    | 'storage'
    | 'contentBillingWorkflow'
    | 'mediaEnrichmentWorkflow'
    | 'mediaTranscriptionTimingLogs'
> &
    YoutubeTranscriptDataPorts

export class YoutubeTranscriptDataLogic extends Logic<
    YoutubeTranscriptDataDeps,
    Record<string, never>
> {
    constructor(deps: YoutubeTranscriptDataDeps) {
        super({ deps, initialState: {} })
    }

    private async getYoutubeCoreMetadataForSave(params: {
        userId: string | null
        youtubeId: string
        contentEntityId: string
        currentEntity?: Partial<YoutubeVideoLikeContentEntity>
    }): Promise<Partial<YoutubeContentEntity>> {
        const videoInfo =
            await this.deps.services.youtubeTranscripts.fetchVideoInfo(
                params.youtubeId,
            )
        const title =
            normalizeNonEmptyString(videoInfo.title) ??
            normalizeNonEmptyString(params.currentEntity?.title)

        if (!title) {
            throw new Error(
                `YouTube video metadata missing a title for video ${params.youtubeId}`,
            )
        }

        const thumbnailContentEntityId = getYoutubeThumbnailAssetId(
            params.contentEntityId,
        )
        const existingThumbnailAssetId = normalizeNonEmptyString(
            extractPrimaryYoutubeVideoEntry(params.currentEntity)?.thumbnail
                ?.asset_id,
        )
        const uploadedThumbnailAssetId = thumbnailContentEntityId
            ? await this.ensureYoutubeThumbnailAsset({
                  userId: params.userId,
                  youtubeId: params.youtubeId,
                  assetId: thumbnailContentEntityId,
                  thumbnailUrl: videoInfo.thumbnail_url,
              })
            : undefined
        const thumbnailAssetId =
            uploadedThumbnailAssetId ?? existingThumbnailAssetId
        const metadata: Partial<YoutubeContentEntity> = {
            title,
            description:
                videoInfo.description ??
                params.currentEntity?.description ??
                '',
            published_at: normalizePublishedAt(videoInfo.publish_date),
            channel_id: normalizeNonEmptyString(videoInfo.channel_id),
            channel_title: normalizeNonEmptyString(videoInfo.channel_title),
            media: buildYoutubeMediaEntries(videoInfo, {
                thumbnailAssetId,
                existingEntity: params.currentEntity,
            }),
        }
        return metadata
    }

    // Loads the stored transcript (object storage) back into the video entry.
    async hydrateStoredYoutubeTranscript<
        T extends Partial<YoutubeVideoLikeContentEntity>,
    >(entity: T): Promise<T> {
        if (!entity.media) return entity
        const { media } = await this.deps.storage.contentBodies.hydrateBodies(
            { media: entity.media },
            { transcripts: true },
        )
        return { ...entity, media }
    }

    async getYoutubeMetadataAndTranscriptForSave(params: {
        userId: string | null
        youtubeId: string
        contentEntityId: string
        currentEntity?: Partial<YoutubeVideoLikeContentEntity>
        language?: string
    }): Promise<Partial<YoutubeContentEntity>> {
        // A stored transcript is loaded so it is reused instead of fetched again.
        const currentEntity = await this.hydrateStoredYoutubeTranscript(
            params.currentEntity ?? {},
        )
        const metadataPromise = this.getYoutubeCoreMetadataForSave({
            userId: params.userId,
            youtubeId: params.youtubeId,
            contentEntityId: params.contentEntityId,
            currentEntity,
        })
        const transcriptPromise = this.getYoutubeTranscriptDataOnly({
            userId: params.userId,
            youtubeId: params.youtubeId,
            currentEntity,
            language: params.language,
        }).catch((error) => {
            this.deps.services.logger.error(
                'Failed to fetch YouTube transcript for save hydration',
                { error },
            )
            reportYoutubeEnrichmentIssue({
                backendSentry: this.deps.services.backendSentry,
                error,
                stage: 'fetch-transcript-save-hydration',
                youtubeId: params.youtubeId,
                userId: params.userId,
                extras: {
                    language: normalizeLanguage(params.language ?? 'en'),
                },
            })
            return {} as Partial<YoutubeContentEntity>
        })

        const [metadata, transcriptData] = await Promise.all([
            metadataPromise,
            transcriptPromise,
        ])
        const transcript =
            extractPrimaryYoutubeVideoEntry(transcriptData)?.transcript

        return {
            ...metadata,
            media: transcript
                ? withYoutubeTranscript(
                      {
                          media:
                              getPreferredMediaEntries(
                                  metadata.media,
                                  currentEntity.media,
                              ) ?? [],
                      },
                      transcript,
                  )
                : metadata.media,
        }
    }

    private async uploadYoutubeChannelAvatar(params: {
        channelId: string
        avatarUrl: string
    }): Promise<string | undefined> {
        try {
            const avatar = await this.deps.services.youtube.fetchChannelAvatar(
                params.avatarUrl,
            )
            const assetPath = getYoutubeChannelAvatarAssetPath(params.channelId)
            await this.deps.storage.youtube.uploadImageAsset({
                assetPath,
                bytes: avatar.bytes,
                contentType: avatar.contentType,
            })

            return assetPath
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to upload YouTube channel avatar',
                { error },
            )
            return undefined
        }
    }

    private async hasStoredYoutubeThumbnailAsset(params: {
        assetId: string
    }): Promise<boolean> {
        return this.deps.storage.youtube.hasImageAsset(
            getYoutubeThumbnailAssetPath(params.assetId),
        )
    }

    private async uploadYoutubeThumbnailAsset(params: {
        userId: string | null
        assetId: string
        thumbnailUrl: string
    }): Promise<void> {
        await this.deps.uploadRemoteImageWithRailwayFallback({
            deps: this.deps,
            sourceUrl: params.thumbnailUrl,
            storagePath: `images/${getYoutubeThumbnailAssetPath(params.assetId)}`,
            contentType: 'youtube',
            entityId: params.assetId,
            userId: params.userId ?? undefined,
            optimizeStage: 'optimize-youtube-thumbnail',
            fetchFailureMessage: 'Failed to fetch YouTube thumbnail',
            extras: {
                assetId: params.assetId,
            },
        })
    }

    private async ensureYoutubeThumbnailAsset(params: {
        userId: string | null
        youtubeId: string
        assetId: string
        thumbnailUrl?: string
    }): Promise<string | undefined> {
        const thumbnailUrl = getPreferredString(params.thumbnailUrl)
        if (!thumbnailUrl) {
            return undefined
        }

        const assetId = getYoutubeThumbnailAssetId(params.assetId)
        if (!assetId) {
            return undefined
        }

        try {
            const alreadyStored = await this.hasStoredYoutubeThumbnailAsset({
                assetId,
            })

            if (!alreadyStored) {
                await this.uploadYoutubeThumbnailAsset({
                    userId: params.userId,
                    assetId,
                    thumbnailUrl,
                })
            }

            return assetId
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to upload YouTube thumbnail asset',
                { error },
            )
            reportYoutubeEnrichmentIssue({
                backendSentry: this.deps.services.backendSentry,
                error,
                stage: 'upload-thumbnail',
                youtubeId: params.youtubeId,
                userId: params.userId,
                extras: {
                    assetId,
                },
            })
            return undefined
        }
    }

    private async resolveYoutubeChannelMetadata(params: {
        userId: string | null
        youtubeId: string
        currentEntity: Partial<YoutubeVideoLikeContentEntity>
        initialVideoInfo?: YoutubeVideoInfo | null
        initialChannelInfo?: {
            id?: string
            title?: string
            avatarUrl?: string
        } | null
        persistAvatar?: boolean
    }): Promise<Partial<YoutubeContentEntity>> {
        let channelId = normalizeNonEmptyString(params.currentEntity.channel_id)
        let channelTitle = normalizeNonEmptyString(
            params.currentEntity.channel_title,
        )
        let channelAvatarPath = normalizeNonEmptyString(
            params.currentEntity.channel_avatar_path,
        )
        let videoInfo = params.initialVideoInfo ?? null
        const initialChannelInfo = params.initialChannelInfo ?? null

        if (!channelId || !channelTitle) {
            if (!videoInfo) {
                try {
                    videoInfo =
                        await this.deps.services.youtubeTranscripts.fetchVideoInfo(
                            params.youtubeId,
                        )
                } catch (error) {
                    this.deps.services.logger.error(
                        'Failed to fetch YouTube video metadata for channel enrichment',
                        { error },
                    )
                    reportYoutubeEnrichmentIssue({
                        backendSentry: this.deps.services.backendSentry,
                        error,
                        stage: 'fetch-video-info',
                        youtubeId: params.youtubeId,
                        userId: params.userId,
                    })
                }
            }

            channelId ??= normalizeNonEmptyString(videoInfo?.channel_id)
            channelTitle ??= normalizeNonEmptyString(videoInfo?.channel_title)
        }

        if (channelId && (!channelAvatarPath || !channelTitle)) {
            try {
                const channelInfo =
                    initialChannelInfo ??
                    (await this.deps.services.youtubeChannels.fetchChannelInfo(
                        channelId,
                    ))

                channelTitle ??= normalizeNonEmptyString(channelInfo.title)

                if (
                    params.persistAvatar !== false &&
                    !channelAvatarPath &&
                    channelInfo.avatarUrl
                ) {
                    channelAvatarPath = await this.uploadYoutubeChannelAvatar({
                        channelId,
                        avatarUrl: channelInfo.avatarUrl,
                    })
                }
            } catch (error) {
                this.deps.services.logger.error(
                    'Failed to fetch YouTube channel metadata',
                    { error },
                )
                reportYoutubeEnrichmentIssue({
                    backendSentry: this.deps.services.backendSentry,
                    error,
                    stage: 'fetch-channel-info',
                    youtubeId: params.youtubeId,
                    userId: params.userId,
                    extras: {
                        channelId,
                    },
                })
            }
        }

        const updates: Partial<YoutubeContentEntity> = {}

        if (channelId && channelId !== params.currentEntity.channel_id) {
            updates.channel_id = channelId
        }
        if (
            channelTitle &&
            channelTitle !== params.currentEntity.channel_title
        ) {
            updates.channel_title = channelTitle
        }
        if (
            channelAvatarPath &&
            channelAvatarPath !== params.currentEntity.channel_avatar_path
        ) {
            updates.channel_avatar_path = channelAvatarPath
        }

        return updates
    }

    async getYoutubeMetadataData(
        userId: string | null,
        youtubeId: string,
        currentEntity: Partial<YoutubeVideoLikeContentEntity> = {},
        options: {
            initialVideoInfo?: YoutubeVideoInfo | null
            persistAssets?: boolean
        } = {},
    ): Promise<Partial<YoutubeContentEntity>> {
        const existingChannelId = normalizeNonEmptyString(
            currentEntity.channel_id,
        )
        const existingChannelTitle = normalizeNonEmptyString(
            currentEntity.channel_title,
        )
        const existingChannelAvatarPath = normalizeNonEmptyString(
            currentEntity.channel_avatar_path,
        )

        const videoInfoPromise =
            (async (): Promise<YoutubeVideoInfo | null> => {
                if (options.initialVideoInfo !== undefined) {
                    return options.initialVideoInfo
                }
                if (hasCoreYoutubeMetadataForEnrichment(currentEntity)) {
                    return null
                }

                try {
                    return await this.deps.services.youtubeTranscripts.fetchVideoInfo(
                        youtubeId,
                    )
                } catch (error) {
                    this.deps.services.logger.error(
                        'Failed to fetch YouTube video metadata for save hydration',
                        { error },
                    )
                    reportYoutubeEnrichmentIssue({
                        backendSentry: this.deps.services.backendSentry,
                        error,
                        stage: 'fetch-video-info',
                        youtubeId,
                        userId,
                    })
                    throw error
                }
            })()
        const channelInfoPromise =
            (async (): Promise<YoutubeChannelInfoResult | null> => {
                const shouldFetchExistingChannelInfo =
                    Boolean(existingChannelId) &&
                    (!existingChannelAvatarPath || !existingChannelTitle)
                if (shouldFetchExistingChannelInfo) {
                    try {
                        return await this.deps.services.youtubeChannels.fetchChannelInfo(
                            existingChannelId!,
                        )
                    } catch (error) {
                        this.deps.services.logger.error(
                            'Failed to fetch YouTube channel metadata',
                            { error },
                        )
                        reportYoutubeEnrichmentIssue({
                            backendSentry: this.deps.services.backendSentry,
                            error,
                            stage: 'fetch-channel-info',
                            youtubeId,
                            userId,
                            extras: {
                                channelId: existingChannelId,
                            },
                        })
                        return null
                    }
                }

                const videoInfo = await videoInfoPromise
                const derivedChannelId = normalizeNonEmptyString(
                    videoInfo?.channel_id,
                )
                if (!derivedChannelId) {
                    return null
                }
                if (
                    derivedChannelId === existingChannelId &&
                    existingChannelAvatarPath &&
                    existingChannelTitle
                ) {
                    return null
                }

                const videoChannelThumbnail = pickLargestYoutubeVideoImage(
                    videoInfo?.channel_thumbnail,
                )
                if (videoChannelThumbnail?.url?.trim()) {
                    return {
                        id: derivedChannelId,
                        title: videoInfo?.channel_title,
                        avatarUrl: videoChannelThumbnail.url.trim(),
                    }
                }

                try {
                    return await this.deps.services.youtubeChannels.fetchChannelInfo(
                        derivedChannelId,
                    )
                } catch (error) {
                    this.deps.services.logger.error(
                        'Failed to fetch YouTube channel metadata',
                        { error },
                    )
                    reportYoutubeEnrichmentIssue({
                        backendSentry: this.deps.services.backendSentry,
                        error,
                        stage: 'fetch-channel-info',
                        youtubeId,
                        userId,
                        extras: {
                            channelId: derivedChannelId,
                        },
                    })
                    return null
                }
            })()

        const [videoInfo, channelInfo] = await Promise.all([
            videoInfoPromise,
            channelInfoPromise,
        ])

        const metadata: Partial<YoutubeContentEntity> = {}

        if (videoInfo) {
            const existingThumbnailAssetId = normalizeNonEmptyString(
                extractPrimaryYoutubeVideoEntry(currentEntity)?.thumbnail
                    ?.asset_id,
            )
            const thumbnailContentEntityId = getYoutubeThumbnailAssetId(
                currentEntity.id,
            )
            const uploadedThumbnailAssetId =
                options.persistAssets === false
                    ? undefined
                    : await this.ensureYoutubeThumbnailAsset({
                          userId,
                          youtubeId,
                          assetId:
                              thumbnailContentEntityId ??
                              existingThumbnailAssetId ??
                              '',
                          thumbnailUrl: videoInfo.thumbnail_url,
                      })
            const thumbnailAssetId =
                uploadedThumbnailAssetId ?? existingThumbnailAssetId

            metadata.title = videoInfo.title
            metadata.description = videoInfo.description
            metadata.published_at = normalizePublishedAt(videoInfo.publish_date)
            metadata.channel_id = normalizeNonEmptyString(videoInfo.channel_id)
            metadata.channel_title = normalizeNonEmptyString(
                videoInfo.channel_title,
            )
            metadata.media = buildYoutubeMediaEntries(videoInfo, {
                thumbnailAssetId,
                existingEntity: currentEntity,
            })
        }

        const channelMetadata = await this.resolveYoutubeChannelMetadata({
            userId,
            youtubeId,
            currentEntity: {
                ...currentEntity,
                ...metadata,
            },
            initialVideoInfo: videoInfo,
            initialChannelInfo: channelInfo,
            persistAvatar: options.persistAssets !== false,
        })

        const canonicalChannelId = getPreferredString(
            channelMetadata.channel_id,
            metadata.channel_id,
            currentEntity.channel_id,
        )
        const canonicalChannelTitle = getPreferredString(
            channelMetadata.channel_title,
            metadata.channel_title,
            currentEntity.channel_title,
        )
        const canReuseCurrentAvatar =
            canonicalChannelId != null &&
            canonicalChannelId === existingChannelId

        return {
            title: getPreferredString(metadata.title, currentEntity.title),
            description:
                typeof metadata.description === 'string'
                    ? metadata.description
                    : currentEntity.description,
            published_at: getPreferredNumber(
                metadata.published_at,
                currentEntity.published_at,
            ),
            media: getPreferredMediaEntries(
                metadata.media,
                currentEntity.media,
            ),
            channel_id: canonicalChannelId,
            channel_title: canonicalChannelTitle,
            channel_avatar_path: getPreferredString(
                channelMetadata.channel_avatar_path,
                canReuseCurrentAvatar ? existingChannelAvatarPath : undefined,
            ),
        }
    }

    async getYoutubeTranscriptDataOnly(params: {
        userId: string | null
        youtubeId: string
        language?: string
        currentEntity?: Partial<YoutubeVideoLikeContentEntity> | null
    }): Promise<Partial<YoutubeContentEntity>> {
        const normalizedLanguage = normalizeLanguage(params.language ?? 'en')
        const currentEntity = params.currentEntity ?? {}
        const transcriptMap = normalizeLocalizedTranscriptMap(
            getYoutubePrimaryTranscriptMap(currentEntity),
            {
                defaultLanguage: normalizedLanguage,
            },
        )
        const shouldFetchTranscript =
            !Array.isArray(transcriptMap[normalizedLanguage]) ||
            transcriptMap[normalizedLanguage].length === 0

        let transcriptError: unknown = null
        let hasNoCaptions = false
        const fetchedTranscript = shouldFetchTranscript
            ? await this.deps.services.youtubeTranscripts
                  .fetchTranscript(params.youtubeId, normalizedLanguage)
                  .catch((error) => {
                      // The video has no captions: an expected state, which the
                      // user can resolve by generating a transcript from the audio.
                      if (this.deps.isMissingCaptionError(error)) {
                          hasNoCaptions = true
                          return []
                      }
                      this.deps.services.logger.error(
                          'Error fetching transcript',
                          { error },
                      )
                      transcriptError = error
                      reportYoutubeEnrichmentIssue({
                          backendSentry: this.deps.services.backendSentry,
                          error,
                          stage: 'fetch-transcript',
                          youtubeId: params.youtubeId,
                          userId: params.userId,
                          extras: {
                              language: normalizedLanguage,
                          },
                      })
                      return []
                  })
            : []

        const normalizedTranscript =
            toStoredTranscriptSegments(fetchedTranscript)

        if (shouldFetchTranscript && normalizedTranscript.length > 0) {
            transcriptMap[normalizedLanguage] = normalizedTranscript
        }

        const hasMetadata = Object.keys(currentEntity).length > 0
        const hasStoredTranscript = Object.values(transcriptMap).some(
            (segments) => Array.isArray(segments) && segments.length > 0,
        )

        if (shouldFetchTranscript && !hasStoredTranscript && hasNoCaptions) {
            return {
                media: updatePrimaryYoutubeVideoEntry(
                    currentEntity,
                    (currentVideo) => ({
                        type: 'video',
                        ...currentVideo,
                        transcript: {},
                        transcript_status: 'unavailable',
                    }),
                ),
            }
        }

        if (
            shouldFetchTranscript &&
            !hasStoredTranscript &&
            transcriptError == null &&
            hasMetadata
        ) {
            transcriptMap[normalizedLanguage] =
                buildYoutubeNoSpeechTranscriptSegments()
        }

        if (!hasStoredTranscript && !hasMetadata) {
            if (transcriptError instanceof Error) {
                throw transcriptError
            }
            throw new Error(
                transcriptError != null
                    ? `Error fetching transcript: ${String(transcriptError)}`
                    : 'No transcript or video metadata returned from providers',
            )
        }

        if (
            shouldFetchTranscript &&
            !hasStoredTranscript &&
            transcriptError == null
        ) {
            reportYoutubeEnrichmentIssue({
                backendSentry: this.deps.services.backendSentry,
                error: new Error(
                    `No transcript available for youtube video ${params.youtubeId}`,
                ),
                stage: 'transcript-unavailable',
                youtubeId: params.youtubeId,
                userId: params.userId,
                extras: {
                    language: normalizedLanguage,
                    hasMetadata,
                },
            })
        }

        return Object.keys(transcriptMap).length > 0
            ? {
                  media: withYoutubeTranscript(currentEntity, transcriptMap),
              }
            : {}
    }

    /**
     * Transcribes the audio of a video without captions, on the user's request
     * and at their cost. The stream link is short-lived and is not stored.
     * Returns the transcript map, or the no-speech marker when the audio has no
     * speech.
     */
    async transcribeYoutubeAudio(params: {
        youtubeId: string
        billingUserId: string
    }): Promise<NonNullable<VideoMediaEntry['transcript']>> {
        const audio = await this.deps.services.youtubeTranscripts.fetchAudio?.(
            params.youtubeId,
        )
        if (!audio) {
            throw new Error('YouTube audio is not available on this server')
        }

        const result = await this.deps.transcribeMediaUrlCandidatesWithBilling({
            deps: this.deps,
            transcriptionWorkflow: this.deps.mediaEnrichmentWorkflow,
            urls: [audio.url],
            redactMediaUrlFromTrace: true,
            billing: getYoutubeAudioTranscriptionBilling({
                userId: params.billingUserId,
                youtubeId: params.youtubeId,
            }),
            mediaDurationMs:
                audio.durationSeconds == null
                    ? null
                    : audio.durationSeconds * 1000,
            mapResult: mapYoutubeCloudflareTranscript,
        })

        if (result?.status === 'success') {
            return result.mappedResult
        }
        if (
            result?.status === 'empty' &&
            !result.transcription.provider_error
        ) {
            return { en: buildYoutubeNoSpeechTranscriptSegments() }
        }
        throw new Error(
            result?.status === 'empty' && result.transcription.provider_error
                ? `Transcription failed: ${result.transcription.provider_error.message}`
                : 'Transcription returned no result',
        )
    }

    async getYoutubeTranscriptData(
        userId: string | null,
        youtubeId: string,
        language: string = 'en',
    ): Promise<YoutubeContentEntity> {
        const normalizedLanguage = normalizeLanguage(language)
        const transcriptRes =
            await this.deps.storage.pageInteractions.getYoutubeTranscriptByExternalId(
                userId ?? '',
                youtubeId,
            )
        const storedEntity = transcriptRes
            ? normalizeStoredYoutubeEntity(
                  await this.hydrateStoredYoutubeTranscript(transcriptRes),
                  normalizedLanguage,
              )
            : null
        const transcriptMap = normalizeLocalizedTranscriptMap(
            getYoutubePrimaryTranscriptMap(storedEntity),
            {
                defaultLanguage: normalizedLanguage,
            },
        )
        const summaryMap = normalizeLocalizedSummaryMap(
            getYoutubePrimarySummaryMap(storedEntity),
            {
                defaultLanguage: normalizedLanguage,
            },
        )
        const shouldFetchTranscript = !transcriptMap[normalizedLanguage]

        let transcriptError: unknown = null
        const transcriptPromise = shouldFetchTranscript
            ? this.deps.services.youtubeTranscripts
                  .fetchTranscript(youtubeId, normalizedLanguage)
                  .catch((error) => {
                      this.deps.services.logger.error(
                          'Error fetching transcript',
                          { error },
                      )
                      transcriptError = error
                      reportYoutubeEnrichmentIssue({
                          backendSentry: this.deps.services.backendSentry,
                          error,
                          stage: 'fetch-transcript',
                          youtubeId,
                          userId,
                          extras: {
                              language: normalizedLanguage,
                          },
                      })
                      return []
                  })
            : Promise.resolve([])
        const metadataPromise: Promise<Partial<YoutubeContentEntity>> =
            this.getYoutubeMetadataData(
                userId,
                youtubeId,
                storedEntity ?? {},
            ).catch((error) => {
                if (getPreferredString(storedEntity?.title)) {
                    return {} as Partial<YoutubeContentEntity>
                }
                throw error
            })

        const [fetchedTranscript, metadataData] = await Promise.all([
            transcriptPromise,
            metadataPromise,
        ])
        const normalizedTranscript =
            toStoredTranscriptSegments(fetchedTranscript)
        let cloudflareFallbackReturnedProviderError = false
        let cloudflareFallbackThrew = false

        if (shouldFetchTranscript && normalizedTranscript.length > 0) {
            transcriptMap[normalizedLanguage] = normalizedTranscript
        } else if (shouldFetchTranscript) {
            const primaryYoutubeVideo =
                extractPrimaryYoutubeVideoEntry(storedEntity) ??
                extractPrimaryYoutubeVideoEntry(metadataData)

            if (primaryYoutubeVideo?.audio_url?.trim()) {
                try {
                    const cloudflareTranscriptResult =
                        await this.deps.transcribeMediaUrlCandidatesWithBilling(
                            {
                                deps: this.deps,
                                transcriptionWorkflow:
                                    this.deps.mediaEnrichmentWorkflow,
                                urls: [primaryYoutubeVideo.audio_url],
                                billing: getYoutubeAudioTranscriptionBilling({
                                    userId,
                                    youtubeId,
                                }),
                                mediaDurationMs:
                                    getYoutubeVideoDurationMs(
                                        primaryYoutubeVideo,
                                    ),
                                mapResult: mapYoutubeCloudflareTranscript,
                            },
                        )

                    if (cloudflareTranscriptResult?.status === 'success') {
                        for (const [languageKey, segments] of Object.entries(
                            cloudflareTranscriptResult.mappedResult,
                        )) {
                            if (
                                Array.isArray(segments) &&
                                segments.length > 0
                            ) {
                                transcriptMap[languageKey] = segments
                            }
                        }
                    } else if (cloudflareTranscriptResult?.status === 'empty') {
                        cloudflareFallbackReturnedProviderError = Boolean(
                            cloudflareTranscriptResult.transcription
                                .provider_error,
                        )
                    }
                } catch (error) {
                    cloudflareFallbackThrew = true
                    this.deps.services.logger.error(
                        'Error fetching transcript from YouTube audio fallback',
                        { error },
                    )
                    if (!(error instanceof SaveInsufficientCreditsError)) {
                        reportYoutubeEnrichmentIssue({
                            backendSentry: this.deps.services.backendSentry,
                            error,
                            stage: 'fetch-transcript-cloudflare-fallback',
                            youtubeId,
                            userId,
                            extras: {
                                language: normalizedLanguage,
                            },
                        })
                    }
                }
            }
        }

        const hasMetadata =
            Object.keys(metadataData).length > 0 || storedEntity != null
        const hasTranscript = Object.values(transcriptMap).some(
            (segments) => Array.isArray(segments) && segments.length > 0,
        )

        if (
            shouldFetchTranscript &&
            !hasTranscript &&
            transcriptError == null &&
            hasMetadata &&
            !cloudflareFallbackReturnedProviderError &&
            !cloudflareFallbackThrew
        ) {
            transcriptMap[normalizedLanguage] =
                buildYoutubeNoSpeechTranscriptSegments()
        }

        const hasStoredTranscript = Object.values(transcriptMap).some(
            (segments) => Array.isArray(segments) && segments.length > 0,
        )

        if (!hasStoredTranscript && !hasMetadata) {
            if (transcriptError instanceof Error) {
                throw transcriptError
            }
            throw new Error(
                transcriptError != null
                    ? `Error fetching transcript: ${String(transcriptError)}`
                    : 'No transcript or video metadata returned from providers',
            )
        }

        if (
            shouldFetchTranscript &&
            !hasStoredTranscript &&
            transcriptError == null
        ) {
            reportYoutubeEnrichmentIssue({
                backendSentry: this.deps.services.backendSentry,
                error: new Error(
                    `No transcript available for youtube video ${youtubeId}`,
                ),
                stage: 'transcript-unavailable',
                youtubeId,
                userId,
                extras: {
                    language: normalizedLanguage,
                    hasMetadata,
                },
            })
        }

        const now = Date.now()
        const resolvedTitle = getPreferredString(
            metadataData.title,
            storedEntity?.title,
        )
        if (!resolvedTitle) {
            throw new Error(
                `YouTube metadata missing title for video ${youtubeId}`,
            )
        }
        const resolvedDescription =
            getPreferredString(
                metadataData.description,
                storedEntity?.description,
            ) ?? ''
        const fallbackSummary = buildYoutubeFallbackSummary({
            description: resolvedDescription,
            title: resolvedTitle,
        })
        const localizedTranscript = transcriptMap[normalizedLanguage]
        const shouldPersistFallbackSummary =
            !summaryMap[normalizedLanguage] &&
            fallbackSummary != null &&
            (!hasStoredTranscript ||
                (Array.isArray(localizedTranscript) &&
                    isYoutubeNoSpeechTranscript(localizedTranscript)))

        if (shouldPersistFallbackSummary) {
            summaryMap[normalizedLanguage] = fallbackSummary
        }

        const videoData: YoutubeContentEntity = {
            id: storedEntity?.id ?? '',
            type: 'youtube',
            external_id: youtubeId,
            title: resolvedTitle,
            description: resolvedDescription,
            media:
                withYoutubeSummary(
                    {
                        media:
                            withYoutubeTranscript(
                                {
                                    media:
                                        getPreferredMediaEntries(
                                            metadataData.media,
                                            storedEntity?.media,
                                        ) ?? [],
                                },
                                transcriptMap,
                            ) ?? [],
                    },
                    summaryMap,
                ) ?? [],
            published_at:
                getPreferredNumber(
                    metadataData.published_at,
                    storedEntity?.published_at,
                ) ?? now,
            created_at:
                getPreferredNumber(storedEntity?.created_at, now) ?? now,
            updated_at: now,
            channel_id: getPreferredString(
                metadataData.channel_id,
                storedEntity?.channel_id,
            ),
            channel_title: getPreferredString(
                metadataData.channel_title,
                storedEntity?.channel_title,
            ),
            channel_avatar_path: getPreferredString(
                metadataData.channel_avatar_path,
                storedEntity?.channel_avatar_path,
            ),
        }

        return videoData
    }

    async getFormattedYoutubeTranscript(
        userId: string | null,
        youtubeId: string,
        options?: {
            startTime?: number
            endTime?: number
            language?: string
        },
    ): Promise<string | null> {
        const language = options?.language ?? 'en'
        const data = await this.getYoutubeTranscriptData(
            userId,
            youtubeId,
            language,
        )

        const transcript = getYoutubePrimaryTranscriptMap(data)
        if (!data || !transcript) {
            return null
        }

        const transcriptData = selectPreferredLocalizedTranscriptValue(
            normalizeLocalizedTranscriptMap(transcript, {
                defaultLanguage: language,
            }),
            language,
        )?.value
        if (!transcriptData) {
            return null
        }

        const transcriptForClustering: YoutubeTranscriptSegment[] =
            transcriptData.map((segment) => ({
                text: segment.text,
                start: normalizeNumericValue(
                    (segment as { start?: unknown }).start ?? segment.offset,
                ),
                offset: normalizeNumericValue(segment.offset),
                duration: normalizeNumericValue(segment.duration),
            }))

        const clustered = clusterTranscript({
            transcript: transcriptForClustering,
            minDuration: options?.startTime !== undefined ? 10 : 30,
            maxDuration: options?.startTime !== undefined ? 30 : 60,
            startTime: options?.startTime,
            endTime: options?.endTime,
        })

        if (clustered.length === 0) {
            return null
        }

        const lastSegment = clustered[clustered.length - 1]
        const totalDuration = lastSegment
            ? lastSegment.offset + lastSegment.duration
            : 0
        const showHours = totalDuration >= 3600

        return clustered
            .map((s) => {
                const seconds = Math.floor(s.offset)
                const h = Math.floor(seconds / 3600)
                const m = Math.floor((seconds % 3600) / 60)
                const resS = seconds % 60

                const timeStr = showHours
                    ? `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${resS.toString().padStart(2, '0')}`
                    : `${m.toString().padStart(2, '0')}:${resS.toString().padStart(2, '0')}`

                return `[${timeStr}] - ${s.text}`
            })
            .join('\n')
    }
}
