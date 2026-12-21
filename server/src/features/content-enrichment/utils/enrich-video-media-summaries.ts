import type {
    MediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import {
    normalizeLocalizedSummaryMap,
    normalizeLocalizedTranscriptMap,
    selectPreferredLocalizedValue,
    selectPreferredLocalizedTranscriptValue,
} from '@app/common/features/youtube/utils/localized-metadata'
import { isTranscriptBodyRef } from '@app/common/features/content-bodies/utils'
import type { BackendStorageModules } from '../../../storage/types'
import type { ContentSummaryWorkflow } from '../../../functions/types'
import { formatTranscriptForSummary } from '../../../utils/transcript-summary-references'

type VideoSummaryCarrier = Extract<MediaEntry, { type: 'video' }>

export type VideoMediaSummaryEnrichmentResult<TMedia extends { type: string }> =
    {
        media: TMedia[]
        updated: boolean
        missingSummaries: boolean
    }

function hasTranscriptWithoutSummary(
    entry: VideoSummaryCarrier,
    requestedLanguage: string = 'en',
): boolean {
    const transcript = selectPreferredLocalizedTranscriptValue(
        normalizeLocalizedTranscriptMap(entry.transcript, {
            defaultLanguage: requestedLanguage,
        }),
        requestedLanguage,
    )
    // A transcript in object storage is only loaded to write its summary.
    if (!transcript && !isTranscriptBodyRef(entry.transcript_ref)) {
        return false
    }

    const summary = selectPreferredLocalizedValue(
        normalizeLocalizedSummaryMap(entry.summary, {
            defaultLanguage: requestedLanguage,
        }),
        requestedLanguage,
    )

    return !(summary?.value.trim().length ?? 0)
}

export function hasMissingVideoMediaSummaries<TMedia extends { type: string }>(
    media: TMedia[],
    requestedLanguage: string = 'en',
): boolean {
    return media.some(
        (entry) =>
            entry.type === 'video' &&
            hasTranscriptWithoutSummary(
                entry as TMedia & VideoSummaryCarrier,
                requestedLanguage,
            ),
    )
}

export async function enrichVideoMediaSummaries<
    TMedia extends { type: string },
>(params: {
    contentSummaryWorkflow: Pick<ContentSummaryWorkflow, 'summarizeForIndexing'>
    contentBodies: BackendStorageModules['contentBodies']
    userId?: string | null
    media: TMedia[]
    onError?: (
        error: unknown,
        context: { mediaIndex: number; language: string },
    ) => void | Promise<void>
}): Promise<VideoMediaSummaryEnrichmentResult<TMedia>> {
    let updated = false

    const media = await Promise.all(
        params.media.map(async (entry, mediaIndex) => {
            if (entry.type !== 'video') {
                return entry
            }

            const videoEntry = entry as TMedia & VideoSummaryCarrier
            const summaryMap = normalizeLocalizedSummaryMap(
                videoEntry.summary,
                {
                    defaultLanguage: 'en',
                },
            )
            const existingSummary = selectPreferredLocalizedValue(
                summaryMap,
                'en',
            )
            if (existingSummary?.value.trim().length) {
                return videoEntry
            }

            const storedTranscript =
                videoEntry.transcript == null &&
                isTranscriptBodyRef(videoEntry.transcript_ref)
                    ? (
                          await params.contentBodies.hydrateBodies(
                              { media: [videoEntry] },
                              { transcripts: true },
                          )
                      ).media[0].transcript
                    : videoEntry.transcript
            const transcript = selectPreferredLocalizedTranscriptValue(
                normalizeLocalizedTranscriptMap(storedTranscript, {
                    defaultLanguage: 'en',
                }),
                'en',
            )
            if (!transcript) {
                return videoEntry
            }

            const transcriptText = formatTranscriptForSummary(transcript.value)
            if (!transcriptText.length) {
                return videoEntry
            }

            const summary =
                await params.contentSummaryWorkflow.summarizeForIndexing({
                    text: transcriptText,
                    userId: params.userId,
                    preserveTranscriptReferences: true,
                    onError: (error) =>
                        params.onError?.(error, {
                            mediaIndex,
                            language: transcript.language,
                        }),
                })
            const normalizedSummary = summary?.trim() ?? ''
            if (!normalizedSummary.length) {
                return videoEntry
            }

            updated = true
            return {
                ...videoEntry,
                summary: {
                    ...summaryMap,
                    [transcript.language]: normalizedSummary,
                } satisfies VideoMediaEntry['summary'],
            }
        }),
    )

    return {
        media,
        updated,
        missingSummaries: hasMissingVideoMediaSummaries(media),
    }
}
