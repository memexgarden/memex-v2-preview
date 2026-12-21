import {
    isUuidString,
    mapCanonicalChunkAnchorContentIdDeterministic,
    mapContentSearchChunkIdDeterministic,
} from '@app/common/features/page-interactions'
import { resolvePdfImageSelectorContentIdFromSourceRef } from '~/utils/image-url'
import { getContentIdForUrl } from '~/utils/page-interactions'
import type { TranscriptSegment } from '@app/common/features/youtube/types'
import {
    buildChatThreadMessageChunks,
    resolveChatThreadChunkIdentity,
    type ChatThreadDurableMessage,
} from './chat-thread-chunks'
import { extractContentText } from '../../extractors/registry'
import {
    splitAnnotationSections,
    extractAnnotationCompiledText,
} from '../../extractors/shared/annotation'
import {
    applyChunkContext,
    type ChunkContextLine,
} from '../../extractors/shared/chunk-context'
import { extractChatThreadEmbeddingTexts } from '../../extractors/shared/chat'
import {
    extractSocialDisplayNameParts,
    normalizeSocialDisplayName,
    normalizeSocialHandle,
} from '../../extractors/shared/social-text-chunks'
import {
    extractFacebookTextParagraphs,
    extractFacebookTranscriptGroups,
    extractFacebookVideoSummaryTexts,
} from '../../extractors/types/facebook'
import {
    extractInstagramCaptionText,
    extractInstagramProfileEmbeddingTexts,
    extractInstagramProfileImageDescriptions,
    extractInstagramTranscriptGroups,
    extractInstagramVideoSummaryTexts,
} from '../../extractors/types/instagram'
import {
    extractTwitterTextParagraphs,
    extractTwitterTranscriptGroups,
    extractTwitterVideoSummaryTexts,
} from '../../extractors/types/twitter'
import {
    extractRedditTextParagraphs,
    extractRedditTranscriptGroups,
    extractRedditVideoSummaryTexts,
} from '../../extractors/types/reddit'
import { extractSubstackPublicationEmbeddingTexts } from '../../extractors/types/substack-publication'
import {
    extractTiktokDescriptionText,
    extractTiktokTranscriptGroups,
    extractTiktokVideoSummaryTexts,
} from '../../extractors/types/tiktok'
import { extractRumbleTranscriptGroups } from '../../extractors/types/rumble'
import {
    extractLinkedInChunkText,
    extractLinkedInTranscriptGroups,
} from '../../extractors/types/linkedin'
import { extractSubredditEmbeddingTexts } from '../../extractors/types/subreddit'
import {
    extractTwitterProfileEmbeddingTexts,
    extractTwitterProfileImageDescriptions,
} from '../../extractors/types/twitter-profile'
import { extractLinkedInProfileEmbeddingTexts } from '../../extractors/types/linkedin-profile'
import { extractLinkedInCompanyEmbeddingTexts } from '../../extractors/types/linkedin-company'
import { extractYoutubeChannelEmbeddingTexts } from '../../extractors/types/youtube-channel'
import { extractWebChunks } from '../../extractors/types/web'
import { extractImageEmbedText } from '../../extractors/types/image'
import {
    extractBookDescriptionText,
    extractBookKindleText,
    extractBookMetadataText,
    extractBookTitleAuthorText,
} from '../../extractors/types/book'
import {
    extractYoutubeDescriptionText,
    extractYoutubePreferredTranscript,
    extractYoutubeSummaryText,
} from '../../extractors/types/youtube'
import { buildPdfDocumentChunks } from './build-pdf-document-chunks'
import { UNEMBEDDED_CHUNK_ROLES } from './embedded-chunk-roles'
import { fetchWithInFilter } from './in-filter'
import {
    buildGenericSelectorChunkSpecs,
    buildWebSelectorChunkSpecs,
    buildYoutubeSelectorChunkSpecs,
    type SelectorChunkSpec,
} from './selector-chunks'
import type { PendingEmbedding } from './types'
import type { FunctionHandlerDeps } from '../../../../functions/types'

const MAX_PDF_CHUNK_CHARS = 3000
const TRANSCRIPT_CHUNK_MAX_CHARS = 3000
const SHORT_TRAILING_TRANSCRIPT_CHUNK_CHARS = Math.floor(
    TRANSCRIPT_CHUNK_MAX_CHARS / 2,
)
const SEARCH_CHUNK_STRATEGY_KEY = 'canonical-chunks'
const SEARCH_CHUNK_STRATEGY_VERSION = 1
const PDF_IMAGE_MARKER_REGEX =
    /<memex_pdf_image\b([^>]*)>([\s\S]*?)<\/memex_pdf_image>/gi
const PDF_IMAGE_MARKER_ATTRIBUTE_REGEX =
    /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

type TextChunkSeed = {
    chunkRole: PendingEmbedding['type']
    fieldKey: string
    text: string
    itemKey?: string
    index?: number
    selectorType?: SelectorChunkSpec['selectorType']
    metadata?: Record<string, unknown>
}

type SourceChunkContext = {
    title: string
    contentType: string
}

export type CanonicalChunkSpec = Omit<
    SelectorChunkSpec,
    'selectorContentId' | 'selectorLibraryId' | 'externalId'
> & {
    externalId: string
    selectorContentId: string
    selectorLibraryId?: string
    searchChunkId?: string
}

const normalizeChunkText = (text: string): string => text.trim()

const toMediaItemKey = (mediaIndex: number): string => `media-${mediaIndex}`

function normalizeRecordString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

const getRecordString = (
    record: Record<string, unknown> | undefined,
    key: string,
): string | undefined => {
    const value = record?.[key]
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

const getImageDescriptionMediaSeeds = (params: {
    contentType: string
    row: Record<string, unknown>
}): TextChunkSeed[] => {
    const media = Array.isArray(params.row.media) ? params.row.media : []

    return media.flatMap((entry, mediaIndex) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            return []
        }

        const item = entry as Record<string, unknown>
        const thumbnail =
            item.thumbnail &&
            typeof item.thumbnail === 'object' &&
            !Array.isArray(item.thumbnail)
                ? (item.thumbnail as Record<string, unknown>)
                : undefined
        const imageRecord = item.type === 'image' ? item : thumbnail
        const text = getRecordString(imageRecord, 'description')
        const assetId = normalizeRecordString(imageRecord?.asset_id)
        if (!text) {
            return []
        }

        return [
            {
                chunkRole: 'imageDescription' as const,
                fieldKey:
                    params.contentType === 'youtube' ||
                    params.contentType === 'youtubeShorts'
                        ? 'thumbnailDescription'
                        : 'imageDescription',
                text,
                itemKey: toMediaItemKey(mediaIndex),
                metadata: {
                    media_index: mediaIndex,
                    ...(assetId
                        ? {
                              asset_id: assetId,
                              image_description_source:
                                  'referenced_image_asset',
                          }
                        : {}),
                },
            },
        ]
    })
}

const joinNonEmptyParts = (parts: Array<string | null | undefined>): string =>
    parts
        .map((part) => part?.trim() ?? '')
        .filter((part) => part.length > 0)
        .join('\n\n')

function resolveCanonicalExternalId(params: {
    contentEntityId: string
    contentType: string
    externalId?: string | null
    row: Record<string, unknown>
}): string {
    const explicitExternalId = params.externalId?.trim()
    if (explicitExternalId) {
        return explicitExternalId
    }

    if (
        (params.contentType === 'web' || params.contentType === 'substack') &&
        typeof params.row.url === 'string' &&
        params.row.url.trim().length > 0
    ) {
        return getContentIdForUrl(params.row.url)
    }

    if (
        params.contentType === 'pdf' &&
        typeof params.row.canonical_fingerprint === 'string' &&
        params.row.canonical_fingerprint.trim().length > 0
    ) {
        return params.row.canonical_fingerprint.trim()
    }

    return params.contentEntityId
}

function buildTextSelectorChunkSeeds(params: {
    items: TextChunkSeed[]
}): SelectorChunkSpec[] {
    return buildGenericSelectorChunkSpecs(
        params.items
            .map((item) => ({
                type: item.chunkRole,
                fieldKey: item.fieldKey,
                ...(item.itemKey ? { itemKey: item.itemKey } : {}),
                ...(item.index != null ? { index: item.index } : {}),
                ...(item.selectorType
                    ? { selectorType: item.selectorType }
                    : {}),
                text: normalizeChunkText(item.text),
                metadata: item.metadata,
            }))
            .filter((item) => item.text.length > 0),
    )
}

function buildTitleChunkSeeds(row: Record<string, unknown>): TextChunkSeed[] {
    const title =
        typeof row.title === 'string' ? normalizeChunkText(row.title) : ''

    return title.length > 0
        ? [{ chunkRole: 'title', fieldKey: 'title', text: title }]
        : []
}

function buildTitleSelectorChunkSpecs(
    row: Record<string, unknown>,
): SelectorChunkSpec[] {
    return buildGenericSelectorChunkSpecs(
        buildTitleChunkSeeds(row).map((item) => ({
            type: item.chunkRole,
            fieldKey: item.fieldKey,
            ...(item.itemKey ? { itemKey: item.itemKey } : {}),
            ...(item.index != null ? { index: item.index } : {}),
            ...(item.selectorType ? { selectorType: item.selectorType } : {}),
            text: item.text,
            metadata: item.metadata,
        })),
    )
}

function buildSocialIdentityChunkSeeds(params: {
    handle?: string
    displayName?: string
    handleFieldKey: string
    nameFieldKey: string
}): SelectorChunkSpec[] {
    const handle = params.handle ? normalizeSocialHandle(params.handle) : ''
    const displayName = params.displayName
        ? normalizeSocialDisplayName(params.displayName)
        : ''
    const nameParts = extractSocialDisplayNameParts(displayName)

    return buildTextSelectorChunkSeeds({
        items: [
            ...(handle
                ? [
                      {
                          chunkRole: 'social_handle' as const,
                          fieldKey: 'socialHandle',
                          text: handle,
                          selectorType: 'social_handle' as const,
                          metadata: {
                              source_field: params.handleFieldKey,
                          },
                      },
                      {
                          chunkRole: 'social_handle_text' as const,
                          fieldKey: 'socialHandleText',
                          text: handle,
                          selectorType: 'social_handle_text' as const,
                          metadata: {
                              source_field: params.handleFieldKey,
                          },
                      },
                  ]
                : []),
            ...(displayName
                ? [
                      {
                          chunkRole: 'social_name_text' as const,
                          fieldKey: 'socialNameText',
                          text: displayName,
                          selectorType: 'social_name_text' as const,
                          metadata: {
                              source_field: params.nameFieldKey,
                          },
                      },
                  ]
                : []),
            ...nameParts.map((part) => ({
                chunkRole: 'social_name_part' as const,
                fieldKey: 'socialNamePart',
                itemKey: part,
                text: part,
                selectorType: 'social_name_part' as const,
                metadata: {
                    source_field: params.nameFieldKey,
                },
            })),
        ],
    })
}

function withCanonicalChunkContext(params: {
    contentType: string
    row: Record<string, unknown>
    spec: SelectorChunkSpec
    sourceContext?: SourceChunkContext | null
}): SelectorChunkSpec {
    if (
        params.contentType === 'web' ||
        params.contentType === 'substack' ||
        params.contentType === 'twitterProfile' ||
        params.contentType === 'chatThread' ||
        params.spec.chunkRole.startsWith('social_') ||
        params.spec.chunkRole === 'title'
    ) {
        return params.spec
    }

    const bodyText = normalizeChunkText(params.spec.text)
    if (bodyText.length === 0) {
        return params.spec
    }

    const contextualText = applyChunkContext({
        contextLines: buildCanonicalChunkContextLines(params),
        bodyText,
    })

    return {
        ...params.spec,
        text: contextualText,
        anchorText: normalizeChunkText(
            params.spec.anchorText ?? params.spec.text,
        ),
    }
}

function buildCanonicalChunkContextLines(params: {
    contentType: string
    row: Record<string, unknown>
    spec: SelectorChunkSpec
    sourceContext?: SourceChunkContext | null
}): ChunkContextLine[] {
    const { contentType, row, spec, sourceContext } = params

    switch (contentType) {
        case 'youtube':
        case 'youtubeShorts':
            return [
                { label: 'Title', value: getRowString(row, 'title') },
                { label: 'Channel', value: getRowString(row, 'channel_title') },
                { label: 'Time', value: formatTimeRange(spec) },
            ]
        case 'rumble':
            return [
                { label: 'Title', value: getRowString(row, 'title') },
                { label: 'Channel', value: getRowString(row, 'author_name') },
                { label: 'Time', value: formatTimeRange(spec) },
            ]
        case 'rumbleChannel':
            return [{ label: 'Channel', value: getRowString(row, 'title') }]
        case 'pdf':
            return [
                { label: 'Title', value: getRowString(row, 'title') },
                { label: 'Pages', value: formatPageRange(spec.metadata) },
            ]
        case 'reddit':
            return [
                { label: 'Title', value: getRowString(row, 'title') },
                {
                    label: 'Subreddit',
                    value: getRowString(row, 'subreddit_name'),
                },
                {
                    label: 'Author',
                    value: formatAuthorContext(row, contentType),
                },
                {
                    label: 'Post',
                    value: isMediaDerivedChunk(spec)
                        ? getRowString(row, 'text')
                        : null,
                },
                { label: 'Time', value: formatTimeRange(spec) },
            ]
        case 'twitter':
        case 'linkedin':
        case 'facebook':
        case 'instagram':
            return [
                {
                    label: 'Author',
                    value: formatAuthorContext(row, contentType),
                },
                {
                    label: 'Post',
                    value: isMediaDerivedChunk(spec)
                        ? getRowString(row, 'text')
                        : null,
                },
                { label: 'Time', value: formatTimeRange(spec) },
            ]
        case 'tiktok':
            return [
                {
                    label: 'Author',
                    value: formatAuthorContext(row, contentType),
                },
                {
                    label: 'Post',
                    value: isMediaDerivedChunk(spec)
                        ? getRowString(row, 'description')
                        : null,
                },
                { label: 'Time', value: formatTimeRange(spec) },
            ]
        case 'image':
            return [
                {
                    label: 'Source',
                    value: getFirstRowString(row, ['source_title', 'title']),
                },
            ]
        case 'annotation':
            return [
                { label: 'Source', value: sourceContext?.title },
                {
                    label: 'Source type',
                    value: sourceContext
                        ? formatContentTypeContext(sourceContext.contentType)
                        : null,
                },
            ]
        case 'subreddit':
            return [
                { label: 'Title', value: getRowString(row, 'title') },
                {
                    label: 'Subreddit',
                    value: getRowString(row, 'subreddit_name'),
                },
            ]
        case 'substackPublication':
            return [
                { label: 'Publication', value: getRowString(row, 'title') },
                { label: 'Author', value: getRowString(row, 'author_name') },
            ]
        case 'twitterProfile':
        case 'instagramProfile':
        case 'linkedinProfile':
            return buildProfileChunkContextLines(row)
        case 'linkedinCompany':
            return [{ label: 'Company', value: getRowString(row, 'name') }]
        case 'youtubeChannel':
            return [
                { label: 'Channel', value: getRowString(row, 'title') },
                { label: 'Handle', value: getRowString(row, 'channel_handle') },
            ]
        case 'book':
        case 'audiobook':
            return [
                { label: 'Title', value: getRowString(row, 'title') },
                { label: 'Authors', value: formatStringList(row.authors) },
                { label: 'Narrators', value: formatStringList(row.narrators) },
            ]
        default:
            return []
    }
}

function getRowString(row: Record<string, unknown>, key: string): string {
    return typeof row[key] === 'string' ? row[key].trim() : ''
}

function getFirstRowString(
    row: Record<string, unknown>,
    keys: string[],
): string {
    for (const key of keys) {
        const value = getRowString(row, key)
        if (value.length > 0) {
            return value
        }
    }

    return ''
}

function formatStringList(value: unknown): string {
    return Array.isArray(value)
        ? value
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim())
              .filter(Boolean)
              .join(', ')
        : ''
}

function formatContentTypeContext(contentType: string): string {
    switch (contentType) {
        case 'web':
        case 'substack':
            return 'Web page'
        case 'pdf':
            return 'PDF'
        case 'youtube':
        case 'youtubeShorts':
            return 'YouTube video'
        case 'rumble':
            return 'Rumble video'
        case 'twitter':
            return 'Tweet'
        case 'instagram':
            return 'Instagram post'
        case 'instagramProfile':
            return 'Instagram profile'
        case 'reddit':
            return 'Reddit post'
        case 'image':
            return 'Image'
        default:
            return contentType
    }
}

function formatAuthorContext(
    row: Record<string, unknown>,
    contentType: string,
): string {
    if (contentType === 'tiktok') {
        const author =
            row.author &&
            typeof row.author === 'object' &&
            !Array.isArray(row.author)
                ? (row.author as {
                      nickname?: unknown
                      uniqueId?: unknown
                  })
                : null
        return formatNameAndHandle({
            name: typeof author?.nickname === 'string' ? author.nickname : '',
            handle: typeof author?.uniqueId === 'string' ? author.uniqueId : '',
        })
    }

    return formatNameAndHandle({
        name: getRowString(row, 'author_name'),
        handle: getRowString(row, 'author_handle'),
    })
}

export function buildProfileChunkContextLines(
    row: Record<string, unknown>,
): ChunkContextLine[] {
    return [
        {
            label: 'Profile',
            value: formatNameAndHandle({
                name: getRowString(row, 'author_name'),
                handle: getRowString(row, 'author_handle'),
            }),
        },
    ]
}

function formatNameAndHandle(params: { name: string; handle: string }): string {
    const name = params.name.trim()
    const handle = params.handle.trim()
    const displayHandle =
        handle.length > 0 && !handle.startsWith('@') ? `@${handle}` : handle

    if (
        name.length > 0 &&
        displayHandle.length > 0 &&
        name.toLowerCase() !== displayHandle.toLowerCase()
    ) {
        return `${name} (${displayHandle})`
    }

    return name || displayHandle
}

function isMediaDerivedChunk(spec: SelectorChunkSpec): boolean {
    return (
        spec.chunkRole === 'imageDescription' ||
        spec.chunkRole === 'videoSummary' ||
        spec.chunkRole === 'video_transcript' ||
        spec.selectorType === 'image_description' ||
        spec.selectorType === 'transcript_chunk'
    )
}

function formatTimeRange(spec: SelectorChunkSpec): string | null {
    if (
        typeof spec.startTime !== 'number' ||
        typeof spec.endTime !== 'number'
    ) {
        return null
    }

    return `${formatTimestamp(spec.startTime)}-${formatTimestamp(spec.endTime)}`
}

function formatTimestamp(seconds: number): string {
    const safeSeconds = Math.max(0, Math.floor(seconds))
    const hours = Math.floor(safeSeconds / 3600)
    const minutes = Math.floor((safeSeconds % 3600) / 60)
    const remainingSeconds = safeSeconds % 60
    const paddedMinutes =
        hours > 0 ? String(minutes).padStart(2, '0') : String(minutes)
    const paddedSeconds = String(remainingSeconds).padStart(2, '0')

    return hours > 0
        ? `${hours}:${paddedMinutes}:${paddedSeconds}`
        : `${paddedMinutes}:${paddedSeconds}`
}

function formatPageRange(
    metadata: Record<string, unknown> | undefined,
): string {
    const pageStart = toPositiveInteger(metadata?.pageStart)
    const pageEnd = toPositiveInteger(metadata?.pageEnd)

    if (pageStart == null && pageEnd == null) {
        return ''
    }
    if (pageStart != null && pageEnd != null && pageEnd !== pageStart) {
        return `${pageStart}-${pageEnd}`
    }

    return String(pageStart ?? pageEnd)
}

function toPositiveInteger(value: unknown): number | null {
    const numberValue = typeof value === 'number' ? value : Number(value)
    return Number.isInteger(numberValue) && numberValue > 0 ? numberValue : null
}

function toRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

function getSourceContextTitle(row: {
    type: string
    metadata: unknown
    external_id?: string | null
}): string {
    const metadata = toRecord(row.metadata)
    const title = getFirstRowString(metadata, [
        'title',
        'source_title',
        'name',
        'author_name',
    ])

    return title || row.external_id?.trim() || ''
}

async function resolveAnnotationSourceContext(params: {
    deps: FunctionHandlerDeps
    contentEntityId: string
}): Promise<SourceChunkContext | null> {
    const relationships =
        await params.deps.storage.search.getRelationshipsInvolvingContentEntity(
            params.contentEntityId,
        )

    const sourceIds = (relationships ?? [])
        .map((relationship) =>
            relationship.source_id === params.contentEntityId
                ? relationship.target_id
                : relationship.source_id,
        )
        .filter((id): id is string => Boolean(id))

    if (sourceIds.length === 0) {
        return null
    }

    const sourceRows = await fetchWithInFilter({
        ids: sourceIds,
        fetchByIds: async (ids) => {
            return (await params.deps.storage.search.getContentEntitiesForSourceContext(
                ids,
            )) as Array<{
                id: string
                type: string
                metadata: unknown
                external_id?: string
            }>
        },
    })

    const sourceRow = sourceRows?.find((row) => row.id === sourceIds[0])
    if (!sourceRow) {
        return null
    }

    const title = getSourceContextTitle(sourceRow)
    return title
        ? {
              title,
              contentType: sourceRow.type,
          }
        : null
}

type ExtractedPdfImageMarker = {
    pageNumber: number
    imageIndex: number
    visualType: string
    sourceRef: string
    text: string
}

function buildPdfImageMarkerMetadata(marker: ExtractedPdfImageMarker): {
    pageStart: number
    pageEnd: number
    media_index: number
    visual_type: string
    source_ref: string
    image_description_source: 'extracted_pdf_image' | 'ocr_page_render'
} {
    const assetId = resolvePdfImageSelectorContentIdFromSourceRef({
        sourceRef: marker.sourceRef,
    })

    return {
        pageStart: marker.pageNumber,
        pageEnd: marker.pageNumber,
        media_index: marker.imageIndex,
        visual_type: marker.visualType,
        source_ref: marker.sourceRef,
        image_description_source: assetId
            ? 'extracted_pdf_image'
            : 'ocr_page_render',
    }
}

function parsePdfImageMarkerAttributes(rawAttributes: string): {
    index?: number
    type?: string
    sourceRef?: string
} {
    const attrs: Record<string, string> = {}
    for (const match of rawAttributes.matchAll(
        PDF_IMAGE_MARKER_ATTRIBUTE_REGEX,
    )) {
        attrs[match[1]] = (match[2] ?? match[3] ?? '').trim()
    }

    const parsedIndex = Number.parseInt(attrs.index ?? '', 10)

    return {
        ...(Number.isFinite(parsedIndex) && parsedIndex > 0
            ? { index: parsedIndex }
            : {}),
        ...(attrs.type ? { type: attrs.type } : {}),
        ...(attrs.source_ref ? { sourceRef: attrs.source_ref } : {}),
    }
}

function extractPdfImageMarkersFromPage(params: {
    pageNumber: number
    text: string
}): {
    text: string
    imageMarkers: ExtractedPdfImageMarker[]
} {
    const imageMarkers: ExtractedPdfImageMarker[] = []
    const text = params.text.replace(
        PDF_IMAGE_MARKER_REGEX,
        (_fullMatch, rawAttributes: string, rawBody: string) => {
            const markerText = normalizeChunkText(rawBody)
            if (markerText.length === 0) {
                return '\n\n'
            }

            const attrs = parsePdfImageMarkerAttributes(rawAttributes)
            imageMarkers.push({
                pageNumber: params.pageNumber,
                imageIndex: attrs.index ?? imageMarkers.length + 1,
                visualType: attrs.type ?? 'other',
                sourceRef: attrs.sourceRef ?? 'none',
                text: markerText,
            })

            return '\n\n'
        },
    )

    return {
        text,
        imageMarkers,
    }
}

function buildVideoTranscriptSelectorChunkSpecs<
    Group extends {
        language: string
        segments: TranscriptSegment[]
        videoIndex: number
    },
>(groups: Group[]): SelectorChunkSpec[] {
    return groups.flatMap((group) => {
        const hasSpeakerIds = group.segments.some((segment) =>
            getTranscriptSegmentSpeakerId(segment),
        )
        if (!hasSpeakerIds) {
            return buildYoutubeSelectorChunkSpecs({
                transcript: group.segments,
                itemKey: toMediaItemKey(group.videoIndex),
            }).map((chunk) => ({
                ...chunk,
                metadata: {
                    media_index: group.videoIndex,
                    language: group.language,
                },
            }))
        }

        const runs: Array<{
            speakerId?: string
            segments: TranscriptSegment[]
        }> = []
        for (const segment of group.segments) {
            const speakerId = getTranscriptSegmentSpeakerId(segment)
            const currentRun = runs[runs.length - 1]
            if (currentRun && currentRun.speakerId === speakerId) {
                currentRun.segments.push(segment)
            } else {
                runs.push({ speakerId, segments: [segment] })
            }
        }

        let nextIndex = 0
        return runs.flatMap((run) => {
            const runChunks = mergeShortTrailingTranscriptChunk(
                buildYoutubeSelectorChunkSpecs({
                    // Speaker-aware transcripts must keep speaker turns as hard
                    // chunking boundaries, even when a turn is shorter than the
                    // transcript clusterer's preferred minimum duration.
                    transcript: run.segments,
                    itemKey: toMediaItemKey(group.videoIndex),
                }),
            )

            return runChunks.map((chunk) => ({
                ...chunk,
                index: nextIndex++,
                metadata: {
                    media_index: group.videoIndex,
                    language: group.language,
                    ...(run.speakerId
                        ? {
                              speaker_id: normalizeSpeakerIdForMetadata(
                                  run.speakerId,
                              ),
                          }
                        : {}),
                },
            }))
        })
    })
}

function mergeShortTrailingTranscriptChunk(
    chunks: SelectorChunkSpec[],
): SelectorChunkSpec[] {
    if (chunks.length < 2) {
        return chunks
    }

    const trailingChunk = chunks[chunks.length - 1]
    const trailingText = trailingChunk.text.trim()
    if (
        trailingText.length === 0 ||
        trailingText.length >= SHORT_TRAILING_TRANSCRIPT_CHUNK_CHARS
    ) {
        return chunks
    }

    const previousChunk = chunks[chunks.length - 2]
    const mergedPreviousChunk: SelectorChunkSpec = {
        ...previousChunk,
        text: `${previousChunk.text.trim()} ${trailingText}`.trim(),
        endTime: trailingChunk.endTime ?? previousChunk.endTime,
    }

    return [...chunks.slice(0, -2), mergedPreviousChunk]
}

function getTranscriptSegmentSpeakerId(
    segment: TranscriptSegment,
): string | undefined {
    const rawSpeakerId = (segment as { speakerId?: unknown }).speakerId
    if (typeof rawSpeakerId === 'string' && rawSpeakerId.trim().length > 0) {
        return rawSpeakerId.trim()
    }
    if (typeof rawSpeakerId === 'number' && Number.isFinite(rawSpeakerId)) {
        return String(rawSpeakerId)
    }
    return undefined
}

function normalizeSpeakerIdForMetadata(speakerId: string): string | number {
    const trimmedSpeakerId = speakerId.trim()
    if (/^\d+$/.test(trimmedSpeakerId)) {
        return Number(trimmedSpeakerId)
    }
    return trimmedSpeakerId
}

async function buildBaseChunkSpecs(params: {
    contentEntityId: string
    contentType: string
    row: Record<string, unknown>
    externalId: string
}): Promise<SelectorChunkSpec[]> {
    switch (params.contentType) {
        case 'web':
        case 'substack':
        case 'chatgpt':
        case 'claude': {
            const chunks = await extractWebChunks(params.row)
            return [
                ...buildTitleSelectorChunkSpecs(params.row),
                ...buildWebSelectorChunkSpecs({
                    chunks,
                }),
            ].map((chunk) => ({
                ...chunk,
                externalId: params.externalId,
            }))
        }
        case 'youtube':
        case 'youtubeShorts': {
            const descriptionText = extractYoutubeDescriptionText(params.row)
            const summaryText = extractYoutubeSummaryText(params.row)
            const transcript = extractYoutubePreferredTranscript(params.row)
            return [
                ...buildTitleSelectorChunkSpecs(params.row),
                ...buildTextSelectorChunkSeeds({
                    items: descriptionText
                        ? [
                              {
                                  chunkRole: 'description',
                                  fieldKey: 'description',
                                  text: descriptionText,
                                  selectorType: 'description' as const,
                              },
                          ]
                        : [],
                }),
                ...buildTextSelectorChunkSeeds({
                    items: summaryText
                        ? [
                              {
                                  chunkRole: 'summary',
                                  fieldKey: 'summary',
                                  text: summaryText,
                                  selectorType: 'summary' as const,
                              },
                          ]
                        : [],
                }),
                ...(transcript
                    ? buildYoutubeSelectorChunkSpecs({
                          transcript: transcript.segments,
                      })
                    : []
                ).map((chunk) => ({
                    ...chunk,
                    externalId: params.externalId,
                })),
            ]
        }
        case 'book':
        case 'audiobook': {
            const titleText = extractBookTitleAuthorText(params.row)
            const descriptionText = [
                extractBookDescriptionText(params.row),
                formatStringList(params.row.categories),
            ]
                .filter(Boolean)
                .join('\n\n')
            const metadataText = extractBookMetadataText(params.row)
            const kindleText = extractBookKindleText(params.row)

            return buildTextSelectorChunkSeeds({
                items: [
                    ...(titleText
                        ? [
                              {
                                  chunkRole: 'title' as const,
                                  fieldKey: 'title',
                                  text: titleText,
                              },
                          ]
                        : []),
                    ...(descriptionText
                        ? [
                              {
                                  chunkRole: 'description' as const,
                                  fieldKey: 'description',
                                  text: descriptionText,
                              },
                          ]
                        : []),
                    ...(metadataText
                        ? [
                              {
                                  chunkRole: 'metadata' as const,
                                  fieldKey: 'metadata',
                                  text: metadataText,
                              },
                          ]
                        : []),
                    ...(kindleText
                        ? [
                              {
                                  chunkRole: 'kindle' as const,
                                  fieldKey: 'kindle',
                                  text: kindleText,
                              },
                          ]
                        : []),
                ],
            })
        }
        case 'pdf': {
            const rawPages = Array.isArray(params.row.pages)
                ? (params.row.pages as Array<{
                      pageNumber?: unknown
                      text?: unknown
                  }>)
                : []
            const pagesWithImageMarkers = rawPages.map((page) => {
                const pageNumber =
                    typeof page.pageNumber === 'number'
                        ? page.pageNumber
                        : Number(page.pageNumber) || 0
                const extracted = extractPdfImageMarkersFromPage({
                    pageNumber,
                    text: typeof page.text === 'string' ? page.text : '',
                })

                return {
                    pageNumber,
                    text: extracted.text,
                    imageMarkers: extracted.imageMarkers,
                }
            })
            const pdfChunks = buildPdfDocumentChunks({
                pages: pagesWithImageMarkers.map((page) => ({
                    pageNumber: page.pageNumber,
                    text: page.text,
                })),
            })
            const imageMarkersByPageNumber = new Map<
                number,
                ExtractedPdfImageMarker[]
            >()
            for (const page of pagesWithImageMarkers) {
                if (page.imageMarkers.length === 0) {
                    continue
                }

                imageMarkersByPageNumber.set(page.pageNumber, page.imageMarkers)
            }

            const abstractText =
                typeof params.row.abstract === 'string'
                    ? normalizeChunkText(params.row.abstract)
                    : ''
            const emittedImageMarkers = new Set<ExtractedPdfImageMarker>()
            const pdfChunkAndImageItems = pdfChunks.flatMap((chunk, index) => {
                const chunkPageNumbers = Array.from(
                    { length: chunk.pageEnd - chunk.pageStart + 1 },
                    (_unused, offset) => chunk.pageStart + offset,
                )
                const imageMarkers = Array.from(chunkPageNumbers)
                    .flatMap(
                        (pageNumber) =>
                            imageMarkersByPageNumber.get(pageNumber) ?? [],
                    )
                    .filter((marker) => {
                        if (emittedImageMarkers.has(marker)) {
                            return false
                        }

                        emittedImageMarkers.add(marker)
                        return true
                    })

                return [
                    {
                        chunkRole: 'chunk' as const,
                        fieldKey: 'pdfChunk',
                        text: chunk.text.slice(0, MAX_PDF_CHUNK_CHARS),
                        index,
                        metadata: {
                            pageStart: chunk.pageStart,
                            pageEnd: chunk.pageEnd,
                            charCount: chunk.charCount,
                            tokenEstimate: chunk.tokenEstimate,
                        },
                    },
                    ...imageMarkers.map((marker) => ({
                        chunkRole: 'imageDescription' as const,
                        fieldKey: 'pdfImageDescription',
                        itemKey: `page-${marker.pageNumber}-image-${marker.imageIndex}`,
                        text: marker.text,
                        selectorType: 'image_description' as const,
                        metadata: buildPdfImageMarkerMetadata(marker),
                    })),
                ]
            })
            const coveredTextChunkPageNumbers = new Set(
                pdfChunks.flatMap((chunk) =>
                    Array.from(
                        { length: chunk.pageEnd - chunk.pageStart + 1 },
                        (_unused, offset) => chunk.pageStart + offset,
                    ),
                ),
            )
            const imageOnlyPageItems = pagesWithImageMarkers
                .filter(
                    (page) => !coveredTextChunkPageNumbers.has(page.pageNumber),
                )
                .flatMap((page) =>
                    page.imageMarkers
                        .filter((marker) => {
                            if (emittedImageMarkers.has(marker)) {
                                return false
                            }

                            emittedImageMarkers.add(marker)
                            return true
                        })
                        .map((marker) => ({
                            chunkRole: 'imageDescription' as const,
                            fieldKey: 'pdfImageDescription',
                            itemKey: `page-${marker.pageNumber}-image-${marker.imageIndex}`,
                            text: marker.text,
                            selectorType: 'image_description' as const,
                            metadata: buildPdfImageMarkerMetadata(marker),
                        })),
                )

            return buildTextSelectorChunkSeeds({
                items: [
                    ...buildTitleChunkSeeds(params.row),
                    ...(abstractText
                        ? [
                              {
                                  chunkRole: 'summary' as const,
                                  fieldKey: 'abstract',
                                  text: abstractText,
                                  selectorType: 'summary' as const,
                              },
                          ]
                        : []),
                    ...pdfChunkAndImageItems,
                    ...imageOnlyPageItems,
                ],
            })
        }
        case 'twitter':
            return [
                ...buildTitleSelectorChunkSpecs(params.row),
                ...buildTextSelectorChunkSeeds({
                    items: [
                        ...extractTwitterTextParagraphs(params.row).map(
                            (text, index) => ({
                                chunkRole: 'chunk' as const,
                                fieldKey: 'textChunk',
                                text,
                                index,
                            }),
                        ),
                        ...getImageDescriptionMediaSeeds({
                            contentType: params.contentType,
                            row: params.row,
                        }),
                        ...extractTwitterVideoSummaryTexts(params.row).map(
                            ({ text, videoIndex }) => ({
                                chunkRole: 'videoSummary' as const,
                                fieldKey: 'videoSummary',
                                text,
                                itemKey: toMediaItemKey(videoIndex),
                                metadata: { media_index: videoIndex },
                            }),
                        ),
                    ],
                }),
                ...buildVideoTranscriptSelectorChunkSpecs(
                    extractTwitterTranscriptGroups(params.row),
                ),
            ]
        case 'linkedin': {
            const postText = extractLinkedInChunkText(params.row)
            return [
                ...buildTextSelectorChunkSeeds({
                    items: [
                        ...(postText
                            ? [
                                  {
                                      chunkRole: 'main' as const,
                                      fieldKey: 'main',
                                      text: postText,
                                  },
                              ]
                            : []),
                        ...getImageDescriptionMediaSeeds({
                            contentType: params.contentType,
                            row: params.row,
                        }),
                    ],
                }),
                ...buildVideoTranscriptSelectorChunkSpecs(
                    extractLinkedInTranscriptGroups(params.row),
                ),
            ]
        }
        case 'reddit':
            const redditTitle = normalizeChunkText(
                typeof params.row.title === 'string' ? params.row.title : '',
            )
            const redditTextChunks = extractRedditTextParagraphs(
                params.row,
            ).filter((text) => normalizeChunkText(text) !== redditTitle)
            return [
                ...buildTitleSelectorChunkSpecs(params.row),
                ...buildTextSelectorChunkSeeds({
                    items: [
                        ...redditTextChunks.map((text, index) => ({
                            fieldKey: 'textChunk',
                            chunkRole: 'chunk' as const,
                            text,
                            index,
                        })),
                        ...getImageDescriptionMediaSeeds({
                            contentType: params.contentType,
                            row: params.row,
                        }),
                        ...extractRedditVideoSummaryTexts(params.row).map(
                            ({ text, videoIndex }) => ({
                                chunkRole: 'videoSummary' as const,
                                fieldKey: 'videoSummary',
                                text,
                                itemKey: toMediaItemKey(videoIndex),
                                metadata: { media_index: videoIndex },
                            }),
                        ),
                    ],
                }),
                ...buildVideoTranscriptSelectorChunkSpecs(
                    extractRedditTranscriptGroups(params.row),
                ),
            ]
        case 'tiktok':
            return [
                ...buildTextSelectorChunkSeeds({
                    items: [
                        ...extractTiktokDescriptionText(params.row).map(
                            (text) => ({
                                chunkRole: 'description' as const,
                                fieldKey: 'description',
                                text,
                            }),
                        ),
                        ...getImageDescriptionMediaSeeds({
                            contentType: params.contentType,
                            row: params.row,
                        }),
                        ...extractTiktokVideoSummaryTexts(params.row).map(
                            ({ text, videoIndex }) => ({
                                chunkRole: 'videoSummary' as const,
                                fieldKey: 'videoSummary',
                                text,
                                itemKey: toMediaItemKey(videoIndex),
                                metadata: { media_index: videoIndex },
                            }),
                        ),
                    ],
                }),
                ...buildVideoTranscriptSelectorChunkSpecs(
                    extractTiktokTranscriptGroups(params.row),
                ),
            ]
        case 'facebook':
            return [
                ...buildTextSelectorChunkSeeds({
                    items: [
                        ...extractFacebookTextParagraphs(params.row).map(
                            (text, index) => ({
                                chunkRole: 'text' as const,
                                fieldKey: 'textChunk',
                                text,
                                index,
                            }),
                        ),
                        ...getImageDescriptionMediaSeeds({
                            contentType: params.contentType,
                            row: params.row,
                        }),
                        ...extractFacebookVideoSummaryTexts(params.row).map(
                            ({ text, videoIndex }) => ({
                                chunkRole: 'videoSummary' as const,
                                fieldKey: 'videoSummary',
                                text,
                                itemKey: toMediaItemKey(videoIndex),
                                metadata: { media_index: videoIndex },
                            }),
                        ),
                    ],
                }),
                ...buildVideoTranscriptSelectorChunkSpecs(
                    extractFacebookTranscriptGroups(params.row),
                ),
            ]
        case 'instagram':
            return [
                ...buildTextSelectorChunkSeeds({
                    items: [
                        ...extractInstagramCaptionText(params.row).map(
                            (text, index) => ({
                                chunkRole: 'text' as const,
                                fieldKey: 'captionChunk',
                                text,
                                index,
                            }),
                        ),
                        ...getImageDescriptionMediaSeeds({
                            contentType: params.contentType,
                            row: params.row,
                        }),
                        ...extractInstagramVideoSummaryTexts(params.row).map(
                            ({ text, videoIndex }) => ({
                                chunkRole: 'videoSummary' as const,
                                fieldKey: 'videoSummary',
                                text,
                                itemKey: toMediaItemKey(videoIndex),
                                metadata: { media_index: videoIndex },
                            }),
                        ),
                    ],
                }),
                ...buildVideoTranscriptSelectorChunkSpecs(
                    extractInstagramTranscriptGroups(params.row),
                ),
                ...buildSocialIdentityChunkSeeds({
                    handle: normalizeRecordString(params.row.author_handle),
                    displayName: normalizeRecordString(params.row.author_name),
                    handleFieldKey: 'author_handle',
                    nameFieldKey: 'author_name',
                }),
            ]
        case 'subreddit': {
            const { nameText, descriptionText } =
                extractSubredditEmbeddingTexts(params.row)
            const normalizedTitle = normalizeChunkText(
                typeof params.row.title === 'string' ? params.row.title : '',
            )
            const normalizedSubredditName =
                typeof params.row.subreddit_name === 'string'
                    ? normalizeChunkText(params.row.subreddit_name)
                    : ''
            return [
                ...buildTitleSelectorChunkSpecs(params.row),
                ...buildTextSelectorChunkSeeds({
                    items: [
                        ...((normalizedSubredditName || nameText) &&
                        normalizeChunkText(nameText) !== normalizedTitle
                            ? [
                                  {
                                      chunkRole: 'main' as const,
                                      fieldKey: 'main',
                                      text:
                                          normalizedTitle.length > 0 &&
                                          normalizedSubredditName.length > 0
                                              ? normalizedSubredditName
                                              : nameText,
                                  },
                              ]
                            : []),
                        ...(descriptionText
                            ? [
                                  {
                                      chunkRole: 'summary' as const,
                                      fieldKey: 'summary',
                                      text: descriptionText,
                                      selectorType: 'summary' as const,
                                  },
                              ]
                            : []),
                    ],
                }),
            ]
        }
        case 'substackPublication': {
            const { titleText, descriptionText } =
                extractSubstackPublicationEmbeddingTexts(params.row)
            return [
                ...buildTitleSelectorChunkSpecs({
                    title: titleText,
                }),
                ...buildTextSelectorChunkSeeds({
                    items: descriptionText
                        ? [
                              {
                                  chunkRole: 'summary' as const,
                                  fieldKey: 'summary',
                                  text: descriptionText,
                                  selectorType: 'summary' as const,
                              },
                          ]
                        : [],
                }),
            ]
        }
        case 'twitterProfile': {
            const { nameText, descriptionText } =
                extractTwitterProfileEmbeddingTexts(params.row)
            return [
                ...buildTitleSelectorChunkSpecs({
                    title: nameText,
                }),
                ...buildTextSelectorChunkSeeds({
                    items: [
                        ...(descriptionText
                            ? [
                                  {
                                      chunkRole: 'summary' as const,
                                      fieldKey: 'summary',
                                      text: descriptionText,
                                      selectorType: 'summary' as const,
                                  },
                              ]
                            : []),
                        ...extractTwitterProfileImageDescriptions(
                            params.row,
                        ).map(({ text, mediaIndex }) => {
                            const mediaEntry =
                                Array.isArray(params.row.media) &&
                                params.row.media[mediaIndex] &&
                                typeof params.row.media[mediaIndex] ===
                                    'object' &&
                                !Array.isArray(params.row.media[mediaIndex])
                                    ? (params.row.media[mediaIndex] as Record<
                                          string,
                                          unknown
                                      >)
                                    : undefined
                            const assetId = normalizeRecordString(
                                mediaEntry?.asset_id,
                            )

                            return {
                                chunkRole: 'imageDescription' as const,
                                fieldKey:
                                    mediaIndex === 0
                                        ? 'avatarDescription'
                                        : mediaIndex === 1
                                          ? 'bannerDescription'
                                          : 'imageDescription',
                                text,
                                itemKey: toMediaItemKey(mediaIndex),
                                metadata: {
                                    media_index: mediaIndex,
                                    ...(assetId
                                        ? {
                                              asset_id: assetId,
                                              image_description_source:
                                                  'referenced_image_asset',
                                          }
                                        : {}),
                                },
                            }
                        }),
                    ],
                }),
                ...buildSocialIdentityChunkSeeds({
                    handle: normalizeRecordString(params.row.author_handle),
                    displayName: nameText,
                    handleFieldKey: 'author_handle',
                    nameFieldKey: 'author_name',
                }),
            ]
        }
        case 'instagramProfile': {
            const { nameText, descriptionText } =
                extractInstagramProfileEmbeddingTexts(params.row)
            return [
                ...buildTitleSelectorChunkSpecs({
                    title: nameText,
                }),
                ...buildTextSelectorChunkSeeds({
                    items: [
                        ...(descriptionText
                            ? [
                                  {
                                      chunkRole: 'summary' as const,
                                      fieldKey: 'summary',
                                      text: descriptionText,
                                      selectorType: 'summary' as const,
                                  },
                              ]
                            : []),
                        ...extractInstagramProfileImageDescriptions(
                            params.row,
                        ).map(({ text, mediaIndex }) => {
                            const mediaEntry =
                                Array.isArray(params.row.media) &&
                                params.row.media[mediaIndex] &&
                                typeof params.row.media[mediaIndex] ===
                                    'object' &&
                                !Array.isArray(params.row.media[mediaIndex])
                                    ? (params.row.media[mediaIndex] as Record<
                                          string,
                                          unknown
                                      >)
                                    : undefined
                            const assetId = normalizeRecordString(
                                mediaEntry?.asset_id,
                            )

                            return {
                                chunkRole: 'imageDescription' as const,
                                fieldKey: 'avatarDescription',
                                text,
                                itemKey: toMediaItemKey(mediaIndex),
                                metadata: {
                                    media_index: mediaIndex,
                                    ...(assetId
                                        ? {
                                              asset_id: assetId,
                                              image_description_source:
                                                  'referenced_image_asset',
                                          }
                                        : {}),
                                },
                            }
                        }),
                    ],
                }),
                ...buildSocialIdentityChunkSeeds({
                    handle: normalizeRecordString(params.row.author_handle),
                    displayName: nameText,
                    handleFieldKey: 'author_handle',
                    nameFieldKey: 'author_name',
                }),
            ]
        }
        case 'linkedinProfile': {
            const { nameText, descriptionText } =
                extractLinkedInProfileEmbeddingTexts(params.row)
            return [
                ...buildTitleSelectorChunkSpecs({
                    title: nameText,
                }),
                ...buildTextSelectorChunkSeeds({
                    items: descriptionText
                        ? [
                              {
                                  chunkRole: 'summary' as const,
                                  fieldKey: 'summary',
                                  text: descriptionText,
                                  selectorType: 'summary' as const,
                              },
                          ]
                        : [],
                }),
                ...buildSocialIdentityChunkSeeds({
                    handle: normalizeRecordString(params.row.author_handle),
                    displayName: nameText,
                    handleFieldKey: 'author_handle',
                    nameFieldKey: 'author_name',
                }),
            ]
        }
        case 'linkedinCompany': {
            const { nameText, descriptionText, companyFactsText } =
                extractLinkedInCompanyEmbeddingTexts(params.row)
            return [
                ...buildTitleSelectorChunkSpecs({
                    title: nameText,
                }),
                ...buildTextSelectorChunkSeeds({
                    items: [
                        ...(descriptionText
                            ? [
                                  {
                                      chunkRole: 'summary' as const,
                                      fieldKey: 'summary',
                                      text: descriptionText,
                                      selectorType: 'summary' as const,
                                  },
                              ]
                            : []),
                        ...(companyFactsText
                            ? [
                                  {
                                      chunkRole: 'metadata' as const,
                                      fieldKey: 'companyFacts',
                                      text: companyFactsText,
                                  },
                              ]
                            : []),
                    ],
                }),
            ]
        }
        case 'rumble':
            return [
                ...buildTitleSelectorChunkSpecs(params.row),
                ...buildVideoTranscriptSelectorChunkSpecs(
                    extractRumbleTranscriptGroups(params.row),
                ),
            ]
        case 'rumbleChannel': {
            const channelTitle = normalizeRecordString(params.row.title)
            const channelPath = normalizeRecordString(params.row.channel_path)
            return [
                ...buildTitleSelectorChunkSpecs({ title: channelTitle }),
                ...buildSocialIdentityChunkSeeds({
                    handle: channelPath?.split('/').pop(),
                    displayName: channelTitle,
                    handleFieldKey: 'channel_path',
                    nameFieldKey: 'title',
                }),
            ]
        }
        case 'youtubeChannel': {
            const { titleText, descriptionText } =
                extractYoutubeChannelEmbeddingTexts(params.row)
            return [
                ...buildTitleSelectorChunkSpecs({
                    title: titleText,
                }),
                ...buildTextSelectorChunkSeeds({
                    items: descriptionText
                        ? [
                              {
                                  chunkRole: 'summary' as const,
                                  fieldKey: 'summary',
                                  text: descriptionText,
                                  selectorType: 'summary' as const,
                              },
                          ]
                        : [],
                }),
                ...buildSocialIdentityChunkSeeds({
                    handle: normalizeRecordString(params.row.channel_handle),
                    displayName: titleText,
                    handleFieldKey: 'channel_handle',
                    nameFieldKey: 'title',
                }),
            ]
        }
        case 'annotation': {
            const sections = splitAnnotationSections(
                extractAnnotationCompiledText(params.row),
            )
            return buildTextSelectorChunkSeeds({
                items: [
                    ...(sections.mainText
                        ? [
                              {
                                  chunkRole: 'text' as const,
                                  fieldKey: 'text',
                                  text: sections.mainText,
                              },
                          ]
                        : []),
                    ...sections.referenceTexts.map((text, index) => ({
                        chunkRole: 'reference' as const,
                        fieldKey: 'referenceChunk',
                        text,
                        index,
                    })),
                ],
            })
        }
        case 'chatThread': {
            const messages = Array.isArray(params.row.messages)
                ? (params.row.messages as ChatThreadDurableMessage[])
                : []
            const messageChunks = buildChatThreadMessageChunks(messages)
            if (messageChunks.length > 0) {
                return buildTextSelectorChunkSeeds({
                    items: [
                        ...buildTitleChunkSeeds(params.row),
                        ...messageChunks,
                    ],
                })
            }

            return buildTextSelectorChunkSeeds({
                items: [
                    ...buildTitleChunkSeeds(params.row),
                    ...extractChatThreadEmbeddingTexts(messages).map(
                        (text, index) => ({
                            chunkRole: 'chunk' as const,
                            fieldKey: 'message',
                            text,
                            index,
                        }),
                    ),
                ],
            })
        }
        case 'image': {
            const descriptionText = extractImageEmbedText(params.row)
            const assetId =
                getRowString(params.row, 'asset_id') || params.row.id
            const storagePath = getRowString(params.row, 'storage_path')
            const mimeType = getRowString(params.row, 'mime_type')

            return buildTextSelectorChunkSeeds({
                items: descriptionText
                    ? [
                          {
                              chunkRole: 'imageDescription' as const,
                              fieldKey: 'imageDescription',
                              text: descriptionText,
                              selectorType: 'image_description' as const,
                              metadata: {
                                  ...(typeof assetId === 'string' &&
                                  assetId.trim().length > 0
                                      ? { asset_id: assetId.trim() }
                                      : {}),
                                  ...(storagePath
                                      ? { storage_path: storagePath }
                                      : {}),
                                  ...(mimeType ? { mime_type: mimeType } : {}),
                              },
                          },
                      ]
                    : [],
            })
        }
        default: {
            const embedText = await extractContentText(
                params.contentType,
                params.row,
                'embed',
            )
            return buildTextSelectorChunkSeeds({
                items: embedText
                    ? [{ chunkRole: 'main', fieldKey: 'main', text: embedText }]
                    : [],
            })
        }
    }
}

export async function buildCanonicalChunkSpecs(params: {
    contentEntityId: string
    contentType: string
    externalId?: string | null
    row: Record<string, unknown>
    userId?: string | null
    sourceContext?: SourceChunkContext | null
}): Promise<CanonicalChunkSpec[]> {
    const externalId = resolveCanonicalExternalId({
        contentEntityId: params.contentEntityId,
        contentType: params.contentType,
        externalId: params.externalId,
        row: params.row,
    })
    const baseChunks = (
        await buildBaseChunkSpecs({
            contentEntityId: params.contentEntityId,
            contentType: params.contentType,
            row: params.row,
            externalId,
        })
    )
        .map((chunk) =>
            withCanonicalChunkContext({
                contentType: params.contentType,
                row: params.row,
                spec: chunk,
                sourceContext: params.sourceContext,
            }),
        )
        .map((chunk) => ({
            ...chunk,
            text: normalizeChunkText(chunk.text),
        }))
        .filter((chunk) => chunk.text.length > 0)

    let nextChatMessageOrdinal = 0
    const chatMessageOrdinals = baseChunks.map((chunk) =>
        params.contentType === 'chatThread' && chunk.selectorType !== 'title'
            ? nextChatMessageOrdinal++
            : 0,
    )

    return Promise.all(
        baseChunks.map(async (chunk, index) => {
            const anchorText = normalizeChunkText(
                chunk.anchorText ?? chunk.text,
            )
            const selectorContentId =
                chunk.selectorType === 'image_description' &&
                typeof chunk.metadata?.asset_id === 'string' &&
                isUuidString(chunk.metadata.asset_id.trim()) &&
                chunk.metadata.asset_id.trim() !== params.contentEntityId
                    ? chunk.metadata.asset_id.trim()
                    : chunk.selectorType === 'image_description' &&
                        typeof chunk.metadata?.source_ref === 'string'
                      ? (resolvePdfImageSelectorContentIdFromSourceRef({
                            sourceRef: chunk.metadata.source_ref,
                        }) ??
                        (await mapCanonicalChunkAnchorContentIdDeterministic({
                            externalId,
                            fieldKey: chunk.fieldKey,
                            ...(chunk.itemKey
                                ? { itemKey: chunk.itemKey }
                                : {}),
                            index: chunk.index ?? index,
                        })))
                      : await mapCanonicalChunkAnchorContentIdDeterministic({
                            externalId,
                            fieldKey: chunk.fieldKey,
                            ...(chunk.itemKey
                                ? { itemKey: chunk.itemKey }
                                : {}),
                            index: chunk.index ?? index,
                        })
            const { asset_id: _assetId, ...metadataWithoutAssetId } =
                chunk.metadata ?? {}
            const metadata =
                chunk.selectorType === 'image_description'
                    ? metadataWithoutAssetId
                    : chunk.metadata
            const resolvedIdentity =
                params.contentType === 'chatThread'
                    ? await resolveChatThreadChunkIdentity({
                          contentEntityId: params.contentEntityId,
                          chunk,
                          messageOrdinal: chatMessageOrdinals[index] ?? 0,
                      })
                    : {
                          ordinal: index,
                          searchChunkId:
                              await mapContentSearchChunkIdDeterministic({
                                  contentEntityId: params.contentEntityId,
                                  strategyKey: SEARCH_CHUNK_STRATEGY_KEY,
                                  strategyVersion:
                                      SEARCH_CHUNK_STRATEGY_VERSION,
                                  chunkKind: chunk.selectorType,
                                  ordinal: index,
                              }),
                      }

            return {
                ...chunk,
                metadata,
                index: resolvedIdentity.ordinal,
                anchorText,
                externalId,
                selectorContentId,
                selectorLibraryId: selectorContentId,
                searchChunkId: resolvedIdentity.searchChunkId,
            }
        }),
    )
}

export async function buildCanonicalChunkSpecsForIndexing(params: {
    deps: FunctionHandlerDeps
    contentEntityId: string
    contentType: string
    externalId?: string | null
    row: Record<string, unknown>
    userId: string | null
}): Promise<CanonicalChunkSpec[]> {
    const row = { ...params.row }
    if (params.contentType === 'pdf' && !Array.isArray(row.pages)) {
        const pages = await params.deps.storage.search.getPdfDocumentPages(
            params.contentEntityId,
        )

        row.pages = (pages ?? []).map((page) => ({
            pageNumber: page.page_number,
            text: page.text ?? '',
        }))
    }

    const sourceContext =
        params.contentType === 'annotation'
            ? await resolveAnnotationSourceContext({
                  deps: params.deps,
                  contentEntityId: params.contentEntityId,
              })
            : null

    return buildCanonicalChunkSpecs({
        contentEntityId: params.contentEntityId,
        contentType: params.contentType,
        externalId: params.externalId,
        row,
        userId: params.userId,
        sourceContext,
    })
}

export async function materializeCanonicalChunks(params: {
    deps: FunctionHandlerDeps
    userId: string
    parentContentEntityId: string
    parentLibraryId: string
    parentContentType: string
    externalId?: string | null
    row: Record<string, unknown>
}): Promise<CanonicalChunkSpec[]> {
    return buildCanonicalChunkSpecsForIndexing({
        deps: params.deps,
        contentEntityId: params.parentContentEntityId,
        contentType: params.parentContentType,
        externalId: params.externalId,
        row: params.row,
        userId: params.userId,
    })
}

export function canonicalChunksToPendingEmbeddings(
    chunks: CanonicalChunkSpec[],
): PendingEmbedding[] {
    return chunks
        .filter((chunk) => !UNEMBEDDED_CHUNK_ROLES.includes(chunk.chunkRole))
        .map((chunk) => ({
            type: chunk.chunkRole,
            text: chunk.text,
            metadata: chunk.metadata,
            sourceContentEntityId: chunk.selectorContentId,
            searchChunkId: chunk.searchChunkId,
        }))
}
