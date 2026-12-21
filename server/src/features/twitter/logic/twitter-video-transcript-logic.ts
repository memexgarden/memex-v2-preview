import { Logic } from '@app/common/features/core/logic/logic'
import { mapSharedContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import type {
    TweetYoutubeMediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import { hasResolvedTwitterVideoTranscript } from '@app/common/features/twitter/utils/media'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import type {
    BackendLogicProps,
    SharingRuntimeWorkflow,
} from '../../../functions/types'
import type { BackendStorageModules } from '../../../storage/types'
import type { TwitterContentEnrichmentCollaborators } from '../content-enrichment'
import {
    mapTranscriptSegments,
    mapEmptyTranscriptSegments,
    transcriptHasSpeakerIds,
    transcriptHasSegmentSpeakerIds,
    isMissingAudioProviderError,
    normalizeTranscriptionErrorMessage,
    hasTranscript,
    resolveStoredAudioUrl,
    getTwitterTranscriptSourceUrl,
    getTwitterTranscriptSourceCandidates,
    type EnrichedTwitterVideoEntry,
    type TwitterSpeakerContext,
} from '../utils/enrich-tweet-videos-with-transcripts'

const RECENT_TWITTER_MENTION_SOURCE_LIMIT = 3

type TranscriptionMethod =
    TwitterContentEnrichmentCollaborators['transcribeMediaUrlCandidatesWithBilling']
type TranscriptionParams = Parameters<TranscriptionMethod>[0]
type TranscriptionResult = Awaited<ReturnType<TranscriptionMethod>>
type TranscriptCandidateResult =
    | (Omit<
          Extract<TranscriptionResult, { status: 'success' }>,
          'mappedResult'
      > & {
          mappedResult: VideoMediaEntry['transcript']
      })
    | Extract<TranscriptionResult, { status: 'empty' }>
    | null

interface TwitterVideoTranscriptCollaborators {
    saveContent(
        input: Parameters<SharingRuntimeWorkflow['saveContentEntity']>[0],
    ): ReturnType<SharingRuntimeWorkflow['saveContentEntity']>
    transcribeMediaUrlCandidates(
        params: Omit<
            TranscriptionParams,
            'deps' | 'mapResult' | 'transcriptionWorkflow'
        > & {
            mapResult: typeof mapTranscriptSegments
        },
    ): Promise<TranscriptCandidateResult>
    identifySpeakerIds(
        params: Omit<
            Parameters<
                TwitterContentEnrichmentCollaborators['identifyTranscriptSpeakerIds']
            >[0],
            'deps'
        >,
    ): ReturnType<
        TwitterContentEnrichmentCollaborators['identifyTranscriptSpeakerIds']
    >
    reportAsyncEnrichmentIssue: TwitterContentEnrichmentCollaborators['reportAsyncEnrichmentIssue']
}

type TwitterVideoTranscriptLogicProps = BackendLogicProps<
    'twitter',
    'backendSentry' | 'logger'
> & {
    hydrateBodies: BackendStorageModules['contentBodies']['hydrateBodies']
}

export type TwitterVideoTranscriptInput = {
    tweetId?: string | null
    videos: Array<VideoMediaEntry | TweetYoutubeMediaEntry>
    transcriptSourceUrlsByVideoKey?: Record<string, string>
    failOnVideoTranscriptError?: boolean
    failOnYoutubeReferenceError?: boolean
    speakerContext?: TwitterSpeakerContext | Promise<TwitterSpeakerContext>
    billing?: {
        userId: string
        action: string
        details?: Record<string, unknown>
    }
    processingRequestId?: string
}

export class TwitterVideoTranscriptLogic extends Logic<
    TwitterVideoTranscriptLogicProps,
    Record<string, never>
> {
    constructor(deps: TwitterVideoTranscriptLogicProps) {
        super({ deps, initialState: {} })
    }

    async enrich(
        params: TwitterVideoTranscriptInput & {
            userId: string | null
            collaborators: TwitterVideoTranscriptCollaborators
        },
    ): Promise<{
        updated: boolean
        videos: EnrichedTwitterVideoEntry[]
    }> {
        let updated = false
        const enrichedVideos: EnrichedTwitterVideoEntry[] = []
        // Progress media keys follow the order of video entries in stored `media`.
        let videoMediaIndex = 0

        for (const video of params.videos) {
            if (video.type === 'youtube') {
                const youtubeUrl = video.original_url?.trim()
                if (!youtubeUrl || video.asset_id?.trim()) {
                    enrichedVideos.push(video)
                    continue
                }

                const youtubeVideoId = extractYoutubeIdFromUrl(youtubeUrl)
                if (!youtubeVideoId) {
                    enrichedVideos.push(video)
                    continue
                }

                try {
                    const youtubeReference =
                        await this.createYoutubeReferenceViaSaveFlow({
                            saveContent: params.collaborators.saveContent,
                            videoId: youtubeVideoId,
                        })

                    if (youtubeReference) {
                        updated = true
                        enrichedVideos.push({
                            ...video,
                            ...youtubeReference,
                        })
                        continue
                    }
                } catch (error) {
                    this.deps.services.logger.error(
                        'Failed to fetch transcript for tweet-linked YouTube media via save-content-entity flow',
                        { error },
                    )
                    params.collaborators.reportAsyncEnrichmentIssue({
                        backendSentry: this.deps.services.backendSentry,
                        error,
                        contentType: 'twitter',
                        stage: 'save-youtube-reference',
                        userId: params.billing?.userId ?? params.userId,
                        extras: {
                            videoId: youtubeVideoId,
                            sourceUrl: youtubeUrl,
                        },
                    })
                    if (params.failOnYoutubeReferenceError) {
                        throw error
                    }
                }

                enrichedVideos.push(video)
                continue
            }

            const mediaKey = String(videoMediaIndex)
            videoMediaIndex += 1
            const transcriptSourceUrl = getTwitterTranscriptSourceUrl(
                video,
                params.transcriptSourceUrlsByVideoKey,
            )
            const transcriptSourceCandidates =
                getTwitterTranscriptSourceCandidates(
                    video,
                    params.transcriptSourceUrlsByVideoKey,
                )

            if (hasTranscript(video)) {
                const storedTranscript =
                    await this.loadStoredTwitterVideoTranscript(video)
                const transcriptWithSpeakerIds =
                    await this.identifyMissingTwitterTranscriptSpeakerIds({
                        identifySpeakerIds:
                            params.collaborators.identifySpeakerIds,
                        transcript: storedTranscript,
                        speakerContext: params.speakerContext,
                    })
                if (transcriptWithSpeakerIds) {
                    updated = true
                    enrichedVideos.push({
                        ...video,
                        transcript: transcriptWithSpeakerIds,
                    })
                    continue
                }

                if (
                    transcriptHasSegmentSpeakerIds(storedTranscript) ||
                    !transcriptSourceUrl
                ) {
                    enrichedVideos.push(video)
                    continue
                }
            }

            let transcript: VideoMediaEntry['transcript']
            let transcriptStatus:
                | VideoMediaEntry['transcript_status']
                | undefined
            let transcriptError: string | undefined
            let transcriptionResult: TranscriptCandidateResult = null

            if (transcriptSourceUrl) {
                try {
                    const useSpeakerId =
                        await this.isRecentTwitterMentionSourceTweet({
                            userId: params.userId,
                            reportAsyncEnrichmentIssue:
                                params.collaborators.reportAsyncEnrichmentIssue,
                            tweetId: params.tweetId,
                            billingUserId: params.billing?.userId,
                        })
                    transcriptionResult =
                        await params.collaborators.transcribeMediaUrlCandidates(
                            {
                                urls: transcriptSourceCandidates,
                                ...(useSpeakerId ? { speakerId: true } : {}),
                                mediaDurationMs:
                                    typeof video.duration === 'number'
                                        ? video.duration * 1000
                                        : undefined,
                                billing: params.billing
                                    ? {
                                          userId: params.billing.userId,
                                          action: params.billing.action,
                                          details: {
                                              ...params.billing.details,
                                              videoUrl: video.original_url,
                                              videoThumbnailUrl:
                                                  video.thumbnail?.original_url,
                                          },
                                      }
                                    : undefined,
                                ...(params.processingRequestId
                                    ? {
                                          transcriptionProgress: {
                                              processingRequestId:
                                                  params.processingRequestId,
                                              mediaKey,
                                          },
                                      }
                                    : {}),
                                mapResult: mapTranscriptSegments,
                            },
                        )
                    if (transcriptionResult?.status === 'success') {
                        transcript = transcriptionResult.mappedResult
                        if (transcript) {
                            transcript =
                                (await this.identifyMissingTwitterTranscriptSpeakerIds(
                                    {
                                        identifySpeakerIds:
                                            params.collaborators
                                                .identifySpeakerIds,
                                        transcript,
                                        speakerContext: params.speakerContext,
                                    },
                                )) ?? transcript
                        }
                    } else {
                        const emptyTranscription =
                            transcriptionResult?.transcription
                        if (
                            emptyTranscription &&
                            isMissingAudioProviderError(emptyTranscription)
                        ) {
                            transcript =
                                mapEmptyTranscriptSegments(emptyTranscription)
                            transcriptStatus = 'unavailable'
                        } else if (emptyTranscription) {
                            transcript =
                                mapEmptyTranscriptSegments(emptyTranscription)
                            transcriptStatus = 'empty'
                            this.deps.services.logger.warn(
                                'Tweet video transcription returned no usable transcript content',
                                {
                                    videoUrl:
                                        transcriptionResult?.usedUrl ??
                                        transcriptSourceUrl,
                                    hasText: Boolean(
                                        emptyTranscription?.text?.trim(),
                                    ),
                                    segmentCount:
                                        emptyTranscription?.segments?.length ??
                                        0,
                                },
                            )
                        }
                    }
                } catch (error) {
                    this.deps.services.logger.error(
                        'Failed to transcribe tweet video variant',
                        { error },
                    )
                    params.collaborators.reportAsyncEnrichmentIssue({
                        backendSentry: this.deps.services.backendSentry,
                        error,
                        contentType: 'twitter',
                        stage: 'transcribe-video',
                        userId: params.billing?.userId ?? params.userId,
                        extras: {
                            videoUrl: transcriptSourceUrl,
                        },
                    })
                    transcriptStatus = 'failed'
                    transcriptError = normalizeTranscriptionErrorMessage(error)
                    if (params.failOnVideoTranscriptError) {
                        throw error
                    }
                }
            }

            if (transcript) {
                const usedTranscriptUrl =
                    transcriptionResult?.status === 'success'
                        ? transcriptionResult.usedUrl
                        : transcriptSourceUrl
                const storedAudioUrl = resolveStoredAudioUrl({
                    existingAudioUrl: video.audio_url,
                    usedTranscriptUrl,
                })
                updated = true
                enrichedVideos.push({
                    ...video,
                    ...(storedAudioUrl ? { audio_url: storedAudioUrl } : {}),
                    transcript,
                    ...(transcriptStatus
                        ? { transcript_status: transcriptStatus }
                        : {}),
                    ...(transcriptError
                        ? { transcript_error: transcriptError }
                        : {}),
                })
                continue
            }

            if (transcriptStatus) {
                updated = true
                enrichedVideos.push({
                    ...video,
                    transcript_status: transcriptStatus,
                    ...(transcriptError
                        ? { transcript_error: transcriptError }
                        : {}),
                })
                continue
            }

            enrichedVideos.push(video)
        }

        return { updated, videos: enrichedVideos }
    }

    private async identifyMissingTwitterTranscriptSpeakerIds(params: {
        identifySpeakerIds: TwitterVideoTranscriptCollaborators['identifySpeakerIds']
        transcript: VideoMediaEntry['transcript']
        speakerContext?: TwitterSpeakerContext | Promise<TwitterSpeakerContext>
    }): Promise<VideoMediaEntry['transcript'] | null> {
        if (
            !params.transcript ||
            transcriptHasSpeakerIds(params.transcript) ||
            !transcriptHasSegmentSpeakerIds(params.transcript)
        ) {
            return null
        }

        const speakerContext = await Promise.resolve(params.speakerContext)
        const speakerIds = await params.identifySpeakerIds({
            context: {
                contentType: 'twitter',
                title: speakerContext?.title,
                text: speakerContext?.text,
                authorName: speakerContext?.authorName,
                authorHandle: speakerContext?.authorHandle,
                mentionedProfiles: speakerContext?.mentionedProfiles,
            },
            transcript: params.transcript,
        })

        return speakerIds
            ? ({
                  ...params.transcript,
                  speakerIds,
              } as VideoMediaEntry['transcript'])
            : null
    }

    private async isRecentTwitterMentionSourceTweet(params: {
        userId: string | null
        reportAsyncEnrichmentIssue: TwitterVideoTranscriptCollaborators['reportAsyncEnrichmentIssue']
        tweetId?: string | null
        billingUserId?: string | null
    }): Promise<boolean> {
        const tweetId = params.tweetId?.trim()
        if (!tweetId) {
            return false
        }

        try {
            const recentReplyTweetIds =
                await this.deps.storage.twitter.getRecentTwitterMentionReplyTweetIds(
                    RECENT_TWITTER_MENTION_SOURCE_LIMIT,
                )

            return recentReplyTweetIds.some(
                (inReplyToTweetId) => inReplyToTweetId?.trim() === tweetId,
            )
        } catch (error) {
            params.reportAsyncEnrichmentIssue({
                backendSentry: this.deps.services.backendSentry,
                error,
                contentType: 'twitter',
                stage: 'resolve-twitter-mention-source',
                userId: params.billingUserId ?? params.userId,
                extras: {
                    tweetId,
                },
            })
            return false
        }
    }

    private async loadStoredTwitterVideoTranscript(
        video: VideoMediaEntry,
    ): Promise<VideoMediaEntry['transcript']> {
        if (hasResolvedTwitterVideoTranscript(video)) {
            return video.transcript
        }
        const { media } = await this.deps.hydrateBodies(
            { media: [video] },
            { transcripts: true },
        )
        return media[0].transcript
    }

    private async createYoutubeReferenceViaSaveFlow(params: {
        saveContent: TwitterVideoTranscriptCollaborators['saveContent']
        videoId: string
    }): Promise<TweetYoutubeMediaEntry | null> {
        const now = Date.now()
        const deterministicYoutubeId = await mapSharedContentIdDeterministic({
            type: 'youtube',
            externalId: params.videoId,
        })

        const saveResult = await params.saveContent({
            data: {
                id: deterministicYoutubeId,
                type: 'youtube',
                external_id: params.videoId,
                created_at: now,
                updated_at: now,
            },
            skipUserLibrary: true,
            skipBilling: true,
            waitForEnrichment: true,
        })

        const returnedContentEntityId =
            typeof (saveResult.entity as { contentEntityId?: unknown })
                .contentEntityId === 'string'
                ? ((saveResult.entity as { contentEntityId?: string })
                      .contentEntityId ?? null)
                : null
        const savedContentEntityId = returnedContentEntityId?.trim().length
            ? returnedContentEntityId
            : null
        if (!savedContentEntityId) {
            throw new Error(
                `save-content-entity returned no contentEntityId for youtube video ${params.videoId}`,
            )
        }

        return {
            type: 'youtube',
            asset_id: savedContentEntityId,
            original_url: `https://www.youtube.com/watch?v=${params.videoId}`,
        }
    }
}
