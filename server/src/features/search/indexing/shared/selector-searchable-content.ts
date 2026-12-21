import {
    isVideoTranscriptSelectorType,
    type SelectorType,
    type YoutubeVideoLikeContentEntity,
} from '@app/common/features/page-interactions/types'
import type { FunctionHandlerDeps } from '../../../../functions/types'
import type { ContentEmbeddingType } from './types'
import { fetchWithInFilter } from './in-filter'

const MAX_MEDIA_RANGE_TRANSCRIPT_CHUNKS = 12

export type SearchableSelectorContent = {
    selectorType: SelectorType
    text: string
    embeddingType: ContentEmbeddingType
}

type TranscriptSelectorContent = {
    startTime: number
    endTime: number | null
    text: string
}

export function getPreferredSelectorText(...values: unknown[]): string | null {
    for (const value of values) {
        if (typeof value !== 'string') {
            continue
        }

        const trimmed = value.trim()
        if (trimmed.length > 0) {
            return trimmed
        }
    }

    return null
}

function parseOptionalNumber(value: unknown): number | null {
    if (typeof value !== 'number') {
        return null
    }

    return Number.isFinite(value) ? value : null
}

export function normalizeSelectorType(value: unknown): SelectorType | null {
    if (typeof value !== 'string') {
        return null
    }

    switch (value) {
        case 'text_selector':
        case 'media_range':
        case 'video_screenshot':
        case 'transcript_chunk':
        case 'text_chunk':
        case 'title':
        case 'description':
        case 'summary':
        case 'image_description':
        case 'image':
            return value
        case 'text-selector':
            return 'text_selector'
        case 'youtube-range-selector':
            return 'media_range'
        case 'youtube-screenshot':
            return 'video_screenshot'
        case 'video_transcript':
        case 'transcript-segment':
        case 'youtube-segment':
            return 'transcript_chunk'
        case 'page-segment':
            return 'text_chunk'
        case 'imageDescription':
            return 'image_description'
        default:
            return null
    }
}

async function resolveSelectorTargetId(params: {
    deps: FunctionHandlerDeps
    selectorId: string
}): Promise<string | null> {
    return params.deps.storage.search.getFirstRelationshipTarget(
        params.selectorId,
    )
}

async function loadSelectorTargetYoutubeEntity(params: {
    deps: FunctionHandlerDeps
    selectorId: string
}): Promise<Partial<YoutubeVideoLikeContentEntity> | null> {
    const targetId = await resolveSelectorTargetId({
        deps: params.deps,
        selectorId: params.selectorId,
    })
    if (!targetId) {
        return null
    }

    const data =
        await params.deps.storage.search.getContentEntityTypeAndMetadata(
            targetId,
        )

    if (data?.type !== 'youtube' && data?.type !== 'youtubeShorts') {
        return null
    }

    const metadata = await params.deps.storage.contentBodies.hydrateBodies(
        (data.metadata as Record<string, unknown> | null) ?? {},
        { transcripts: true },
    )

    return {
        id: targetId,
        type: data.type,
        ...metadata,
    } as Partial<YoutubeVideoLikeContentEntity>
}

async function loadRelatedTranscriptSelectorContent(params: {
    deps: FunctionHandlerDeps
    selectorId: string
}): Promise<TranscriptSelectorContent[]> {
    const targetId = await resolveSelectorTargetId({
        deps: params.deps,
        selectorId: params.selectorId,
    })
    if (!targetId) {
        return []
    }

    const selectorIds = [
        ...new Set(
            await params.deps.storage.search.getRelationshipSources(targetId),
        ),
    ]
    if (selectorIds.length === 0) {
        return []
    }

    const selectorRows = await fetchWithInFilter({
        ids: selectorIds,
        fetchByIds: async (ids) => {
            return (await params.deps.storage.search.getSelectorMetadataRows(
                ids,
            )) as Array<{
                metadata: unknown
            }>
        },
    })

    return (selectorRows ?? [])
        .flatMap((row) => {
            const metadata =
                (row.metadata as Record<string, unknown> | null) ?? {}
            if (
                !isVideoTranscriptSelectorType(
                    normalizeSelectorType(metadata.selector_type),
                )
            ) {
                return []
            }

            const text = getPreferredSelectorText(metadata.text, metadata.quote)
            const startTime = parseOptionalNumber(metadata.start_time)
            if (text == null || startTime == null) {
                return []
            }

            return [
                {
                    text,
                    startTime,
                    endTime: parseOptionalNumber(metadata.end_time),
                },
            ]
        })
        .sort((left, right) => left.startTime - right.startTime)
}

function selectMediaRangeTranscriptText(params: {
    contentRow: Record<string, unknown>
    transcriptSelectors: TranscriptSelectorContent[]
}): string | null {
    const startTime = parseOptionalNumber(params.contentRow.start_time)
    if (startTime == null || params.transcriptSelectors.length === 0) {
        return null
    }

    const endTime = parseOptionalNumber(params.contentRow.end_time)
    let selectedTranscriptSelectors: TranscriptSelectorContent[] = []

    if (endTime != null && endTime > startTime) {
        selectedTranscriptSelectors = params.transcriptSelectors.filter(
            (selector) => {
                const selectorEndTime = selector.endTime ?? selector.startTime
                return (
                    selector.startTime <= endTime &&
                    selectorEndTime >= startTime
                )
            },
        )
    } else {
        selectedTranscriptSelectors = params.transcriptSelectors.filter(
            (selector) => {
                const selectorEndTime = selector.endTime ?? selector.startTime
                return (
                    selector.startTime <= startTime &&
                    selectorEndTime >= startTime
                )
            },
        )

        if (selectedTranscriptSelectors.length === 0) {
            const firstFollowingSelector = params.transcriptSelectors.find(
                (selector) => selector.startTime >= startTime,
            )

            if (firstFollowingSelector) {
                selectedTranscriptSelectors = [firstFollowingSelector]
            }
        }

        if (selectedTranscriptSelectors.length === 0) {
            selectedTranscriptSelectors = [
                params.transcriptSelectors[
                    params.transcriptSelectors.length - 1
                ],
            ].filter(
                (selector): selector is TranscriptSelectorContent =>
                    selector != null,
            )
        }
    }

    const selectedTexts: string[] = []
    for (const selector of selectedTranscriptSelectors.slice(
        0,
        MAX_MEDIA_RANGE_TRANSCRIPT_CHUNKS,
    )) {
        if (!selectedTexts.includes(selector.text)) {
            selectedTexts.push(selector.text)
        }
    }

    return getPreferredSelectorText(selectedTexts.join(' '))
}

export function extractExplicitSearchableSelectorContent(
    contentRow: Record<string, unknown>,
): SearchableSelectorContent | null {
    const selectorType = normalizeSelectorType(contentRow.selector_type)
    const quoteOrText = getPreferredSelectorText(
        contentRow.quote,
        contentRow.text,
    )

    if (selectorType === 'text_selector' || selectorType === 'text_chunk') {
        return quoteOrText != null
            ? {
                  selectorType,
                  text: quoteOrText,
                  embeddingType: 'text',
              }
            : null
    }

    if (selectorType === 'title') {
        return quoteOrText != null
            ? {
                  selectorType,
                  text: quoteOrText,
                  embeddingType: 'title',
              }
            : null
    }

    if (selectorType === 'summary') {
        return quoteOrText != null
            ? {
                  selectorType,
                  text: quoteOrText,
                  embeddingType: 'summary',
              }
            : null
    }

    if (selectorType === 'description') {
        return quoteOrText != null
            ? {
                  selectorType,
                  text: quoteOrText,
                  embeddingType: 'description',
              }
            : null
    }

    if (selectorType === 'image_description') {
        return quoteOrText != null
            ? {
                  selectorType,
                  text: quoteOrText,
                  embeddingType: 'imageDescription',
              }
            : null
    }

    if (selectorType === 'image') {
        const text = getPreferredSelectorText(contentRow.description)
        return text != null
            ? {
                  selectorType,
                  text,
                  embeddingType: 'imageDescription',
              }
            : null
    }

    if (isVideoTranscriptSelectorType(selectorType)) {
        const text = getPreferredSelectorText(contentRow.text)
        return text != null
            ? {
                  selectorType,
                  text,
                  embeddingType: 'transcript-segment',
              }
            : null
    }

    if (selectorType === 'media_range') {
        const text = getPreferredSelectorText(contentRow.text)
        return text != null
            ? {
                  selectorType,
                  text,
                  embeddingType: 'text',
              }
            : null
    }

    if (selectorType === 'video_screenshot') {
        const text = getPreferredSelectorText(
            contentRow.text,
            contentRow.description,
        )
        return text != null
            ? {
                  selectorType,
                  text,
                  embeddingType: 'imageDescription',
              }
            : null
    }

    return null
}

export async function resolveSearchableSelectorContent(params: {
    deps: FunctionHandlerDeps
    selectorId: string
    userId?: string | null
    contentRow: Record<string, unknown>
}): Promise<SearchableSelectorContent | null> {
    const explicitContent = extractExplicitSearchableSelectorContent(
        params.contentRow,
    )
    if (explicitContent != null) {
        return explicitContent
    }

    if (
        normalizeSelectorType(params.contentRow.selector_type) !== 'media_range'
    ) {
        return null
    }

    const transcriptTextFromTarget =
        params.deps.searchRuntimeWorkflow.resolveMediaRangeTextFromYoutubeEntity(
            {
                entity: await loadSelectorTargetYoutubeEntity({
                    deps: params.deps,
                    selectorId: params.selectorId,
                }),
                startTime: parseOptionalNumber(params.contentRow.start_time),
                endTime: parseOptionalNumber(params.contentRow.end_time),
            },
        )
    if (transcriptTextFromTarget != null) {
        return {
            selectorType: 'media_range',
            text: transcriptTextFromTarget,
            embeddingType: 'text',
        }
    }

    const transcriptSelectors = await loadRelatedTranscriptSelectorContent({
        deps: params.deps,
        selectorId: params.selectorId,
    })
    const transcriptText = selectMediaRangeTranscriptText({
        contentRow: params.contentRow,
        transcriptSelectors,
    })

    return transcriptText != null
        ? {
              selectorType: 'media_range',
              text: transcriptText,
              embeddingType: 'text',
          }
        : null
}
