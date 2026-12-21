import { clusterTranscript } from '@app/common/features/youtube/utils/cluster-transcript'
import type {
    AnnotationEntity,
    ChatThreadEntity,
    ContentEntity,
    ContentEntityReference,
    ImageContentEntity,
    MediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import {
    getContentEntityUrl,
    getReferencedContentEntityUrl,
} from '~/utils/page-interactions'
import type { TranscriptSegment } from '@app/common/features/youtube/types'
import { resolveTranscriptSpeakerName } from '@app/common/features/youtube/utils/speaker-ids'
import type {
    ReferencesByResultId,
    SearchContentLlmReadyMedia,
    SearchContentLlmReadyResult,
} from '@app/common/features/cloud-functions/services/types'
import { decodeHTML, extractTextFromHtml } from '@app/common/utils/html-utils'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import { COMPACT_SEARCH_SCHEMA_BY_TYPE } from './compact-search-schema'
import { extractChatThreadEmbeddingTexts } from '../extractors/shared/chat'
import type { CanonicalChunkSpec } from '../indexing/shared/canonical-chunks'

export type MaybeContentEntity = ContentEntity & {
    created_at?: number | string
    description?: string
    external_id?: string
    html?: string
    image_description?: string
    metadata?: Record<string, unknown>
    original_url?: string
    quote?: string
    start_time?: number
    end_time?: number
    target_id?: string
    text?: string
    title?: string
    url?: string
}

const TRANSCRIPT_CHUNK_ROLES = new Set([
    'transcript-segment',
    'video_transcript',
])

const IMAGE_DESCRIPTION_CHUNK_ROLES = new Set(['imageDescription'])
const TITLE_CHUNK_ROLES = new Set(['title'])

const CONTENT_CHUNK_ROLES_TO_SKIP = new Set([
    ...TRANSCRIPT_CHUNK_ROLES,
    ...IMAGE_DESCRIPTION_CHUNK_ROLES,
    ...TITLE_CHUNK_ROLES,
])

function toTrimmedString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

function formatTimestamp(seconds: number): string {
    const wholeSeconds = Math.max(0, Math.floor(seconds))
    const hours = Math.floor(wholeSeconds / 3600)
    const minutes = Math.floor((wholeSeconds % 3600) / 60)
    const remainingSeconds = wholeSeconds % 60

    if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, '0')}:${remainingSeconds
            .toString()
            .padStart(2, '0')}`
    }

    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`
}

function formatTimestampRange(start?: unknown, end?: unknown): string | null {
    const normalizedStart =
        typeof start === 'number' && Number.isFinite(start) ? start : null
    const normalizedEnd =
        typeof end === 'number' && Number.isFinite(end) ? end : null

    if (normalizedStart == null && normalizedEnd == null) {
        return null
    }
    if (normalizedStart != null && normalizedEnd != null) {
        return `${formatTimestamp(normalizedStart)}-${formatTimestamp(
            normalizedEnd,
        )}`
    }
    return formatTimestamp(normalizedStart ?? normalizedEnd ?? 0)
}

export function resolveCreatedAt(createdAt: unknown): string | null {
    if (typeof createdAt === 'number' && Number.isFinite(createdAt)) {
        return new Date(createdAt).toISOString()
    }
    if (typeof createdAt === 'string' && createdAt.trim().length > 0) {
        const parsed = new Date(createdAt)
        if (!Number.isNaN(parsed.getTime())) {
            return parsed.toISOString()
        }
    }
    return null
}

export function getEntityRecord(entity: unknown): Record<string, unknown> {
    return entity as unknown as Record<string, unknown>
}

function dedupeStrings(values: string[]): string[] {
    const seen = new Set<string>()
    const deduped: string[] = []

    for (const value of values) {
        const normalized = value.trim()
        if (normalized.length === 0 || seen.has(normalized)) {
            continue
        }
        seen.add(normalized)
        deduped.push(normalized)
    }

    return deduped
}

function normalizeContentEntityReferences(
    references: Array<ContentEntityReference | ContentEntity['id']> | undefined,
): ContentEntityReference[] {
    return (
        references?.map((reference) =>
            typeof reference === 'string' ? { id: reference } : reference,
        ) ?? []
    )
}

export function getNonReplyReferenceIds(
    references: Array<ContentEntityReference | ContentEntity['id']> | undefined,
): ContentEntity['id'][] {
    return normalizeContentEntityReferences(references)
        .filter((reference) => reference.type !== 'reply')
        .map((reference) => reference.id)
}

function getReplyAnnotations(params: {
    ownerId: string
    referencesByResultId: ReferencesByResultId
    entityById: Map<string, ContentEntity>
}): AnnotationEntity[] {
    return normalizeContentEntityReferences(
        params.referencesByResultId[params.ownerId]?.contentEntityIds,
    )
        .filter((reference) => reference.type === 'reply')
        .map((reference) => params.entityById.get(reference.id))
        .filter(
            (entity): entity is AnnotationEntity =>
                entity?.type === 'annotation',
        )
}

export function getAttachedAnnotationEntities(params: {
    ownerId: string
    referencesByResultId: ReferencesByResultId
    entityById: Map<string, ContentEntity>
}): AnnotationEntity[] {
    return normalizeContentEntityReferences(
        params.referencesByResultId[params.ownerId]?.contentEntityIds,
    )
        .filter((reference) => reference.type !== 'reply')
        .map((reference) => params.entityById.get(reference.id))
        .filter(
            (entity): entity is AnnotationEntity =>
                entity?.type === 'annotation',
        )
}

export function resolveEntityUrl(params: {
    entity: MaybeContentEntity
    entityById: Map<string, ContentEntity>
    referencesByResultId: ReferencesByResultId
    runtimeConfig: ImageUrlRuntimeConfig
}): string | null {
    const directUrl = toTrimmedString(params.entity.url)
    if (directUrl.length > 0) {
        return directUrl
    }

    const metadataUrl = toTrimmedString(params.entity.metadata?.url)
    if (metadataUrl.length > 0) {
        return metadataUrl
    }

    const computedUrl = toTrimmedString(
        getReferencedContentEntityUrl(params.entity, params.runtimeConfig, {
            getParentEntity: (id: string) => params.entityById.get(id),
            getRelatedContentIds: (id: string) =>
                getContentEntityReferenceIds(
                    params.referencesByResultId[id]?.contentEntityIds,
                ),
        }),
    )
    if (computedUrl.length > 0) {
        return computedUrl
    }

    const referenceIds = getContentEntityReferenceIds(
        params.referencesByResultId[params.entity.id]?.contentEntityIds,
    )

    for (const referenceId of referenceIds) {
        const referencedEntity = params.entityById.get(referenceId) as
            | MaybeContentEntity
            | undefined

        if (!referencedEntity) {
            continue
        }

        const referencedUrl = toTrimmedString(referencedEntity.url)
        if (referencedUrl.length > 0) {
            return referencedUrl
        }

        if (referencedEntity.type === 'selector') {
            const targetId = toTrimmedString(referencedEntity.target_id)
            const targetEntity = targetId
                ? (params.entityById.get(targetId) as
                      | MaybeContentEntity
                      | undefined)
                : undefined
            const targetUrl = toTrimmedString(targetEntity?.url)

            if (targetUrl.length > 0) {
                return targetUrl
            }
        }
    }

    return null
}

function formatWebMarkdown(chunks: CanonicalChunkSpec[]): string {
    const markdownChunks = dedupeStrings(
        chunks.map((chunk) => {
            const text = chunk.text.trim()
            if (text.length === 0) {
                return ''
            }

            switch (chunk.elementType) {
                case 'header1':
                    return `# ${text}`
                case 'header2':
                    return `## ${text}`
                case 'header3':
                    return `### ${text}`
                case 'header4':
                    return `#### ${text}`
                case 'header5':
                    return `##### ${text}`
                case 'header6':
                    return `###### ${text}`
                case 'blockquote':
                    return text
                        .split('\n')
                        .map((line) => `> ${line}`)
                        .join('\n')
                case 'code':
                    return ['```', text, '```'].join('\n')
                default:
                    return text
            }
        }),
    )

    return markdownChunks.join('\n\n')
}

function buildTitle(entity: MaybeContentEntity): string | undefined {
    const title = dedupeStrings([
        toTrimmedString(entity.title),
        toTrimmedString(getEntityRecord(entity).title),
    ])[0]

    return title || undefined
}

function getVideoMediaEntryForChunk(
    entity: MaybeContentEntity,
    chunk: CanonicalChunkSpec,
): VideoMediaEntry | null {
    const media = Array.isArray(getEntityRecord(entity).media)
        ? (getEntityRecord(entity).media as MediaEntry[])
        : []
    const mediaIndex =
        typeof chunk.metadata?.media_index === 'number' &&
        Number.isFinite(chunk.metadata.media_index)
            ? chunk.metadata.media_index
            : null
    // These extractors store positions in the full media array.
    if (
        mediaIndex != null &&
        (entity.type === 'facebook' ||
            entity.type === 'instagram' ||
            entity.type === 'linkedin')
    ) {
        const entry = media[mediaIndex]
        return entry?.type === 'video' ? entry : null
    }

    const videoEntries = media.filter(
        (entry): entry is VideoMediaEntry => entry.type === 'video',
    )

    return mediaIndex != null
        ? (videoEntries[mediaIndex] ?? null)
        : (videoEntries[0] ?? null)
}

function formatSpeakerTranscriptText(params: {
    text: string
    speakerName?: string | null
}): string {
    const speakerName = params.speakerName?.trim()
    return speakerName ? `${speakerName}: ${params.text}` : params.text
}

function clusterTranscriptBySpeaker(params: {
    transcript: TranscriptSegment[]
    mediaEntry: VideoMediaEntry
}): string[] {
    const runs: Array<{ speakerId?: string; segments: TranscriptSegment[] }> =
        []
    for (const segment of params.transcript) {
        const speakerId = segment.speakerId?.trim() || undefined
        const currentRun = runs[runs.length - 1]
        if (currentRun && currentRun.speakerId === speakerId) {
            currentRun.segments.push(segment)
            continue
        }
        runs.push({ speakerId, segments: [segment] })
    }

    return runs.flatMap((run) =>
        clusterTranscript({
            transcript: run.segments,
            minDuration: 25,
            maxDuration: 40,
        }).map((segment) =>
            formatSpeakerTranscriptText({
                text: segment.text,
                speakerName: resolveTranscriptSpeakerName(
                    params.mediaEntry.transcript,
                    run.speakerId,
                ),
            }),
        ),
    )
}

export function buildTranscriptChunks(params: {
    entity: MaybeContentEntity
    chunks: CanonicalChunkSpec[]
}): string[] | undefined {
    const chunkTexts = dedupeStrings(
        params.chunks
            .filter((chunk) => TRANSCRIPT_CHUNK_ROLES.has(chunk.chunkRole))
            .map((chunk) => {
                const speakerId =
                    typeof chunk.metadata?.speaker_id === 'string'
                        ? chunk.metadata.speaker_id
                        : typeof chunk.metadata?.speaker_id === 'number' &&
                            Number.isFinite(chunk.metadata.speaker_id)
                          ? String(chunk.metadata.speaker_id)
                          : null
                const speakerName = resolveTranscriptSpeakerName(
                    getVideoMediaEntryForChunk(params.entity, chunk)
                        ?.transcript,
                    speakerId,
                )
                return formatSpeakerTranscriptText({
                    text: chunk.text,
                    speakerName,
                })
            }),
    )

    return chunkTexts.length > 0 ? chunkTexts : undefined
}

function buildImageDescription(
    entity: MaybeContentEntity,
    chunks: CanonicalChunkSpec[],
): string | undefined {
    const chunkText = dedupeStrings(
        chunks
            .filter((chunk) =>
                IMAGE_DESCRIPTION_CHUNK_ROLES.has(chunk.chunkRole),
            )
            .map((chunk) => chunk.text),
    ).join('\n\n')

    const directText = dedupeStrings([
        chunkText,
        toTrimmedString(getEntityRecord(entity).image_description),
        toTrimmedString(entity.description),
    ]).join('\n\n')

    return directText || undefined
}

function buildMediaImageDescription(
    mediaEntry: MediaEntry,
    entity: MaybeContentEntity,
): string | undefined {
    const directDescription =
        'description' in mediaEntry
            ? toTrimmedString(mediaEntry.description)
            : ''

    if (directDescription) {
        return directDescription
    }

    const mediaUrl =
        'original_url' in mediaEntry
            ? toTrimmedString(mediaEntry.original_url)
            : ''
    if (!mediaUrl) {
        return undefined
    }

    const imageAnalysis = getEntityRecord(entity).image_analysis
    if (!imageAnalysis || typeof imageAnalysis !== 'object') {
        return undefined
    }

    const analysisEntry =
        (imageAnalysis as Record<string, unknown>)[mediaUrl.toLowerCase()] ??
        (imageAnalysis as Record<string, unknown>)[mediaUrl]

    if (!analysisEntry || typeof analysisEntry !== 'object') {
        return undefined
    }

    return toTrimmedString(
        (analysisEntry as Record<string, unknown>).description,
    )
}

function buildVideoMediaTranscriptChunks(
    mediaEntry: VideoMediaEntry,
    fallbackTranscriptChunks?: string[],
): string[] | undefined {
    if (mediaEntry.transcript && typeof mediaEntry.transcript === 'object') {
        for (const transcript of Object.values(mediaEntry.transcript)) {
            if (!Array.isArray(transcript) || transcript.length === 0) {
                continue
            }

            const transcriptChunks = dedupeStrings(
                clusterTranscriptBySpeaker({
                    mediaEntry,
                    transcript: transcript.map(
                        (segment): TranscriptSegment => ({
                            text: segment.text,
                            duration: Number(segment.duration) || 0,
                            offset: Number(segment.offset) || 0,
                            start: Number(segment.offset) || 0,
                            ...(segment.speakerId
                                ? { speakerId: segment.speakerId }
                                : {}),
                        }),
                    ),
                }),
            )

            if (transcriptChunks.length > 0) {
                return transcriptChunks
            }
        }
    }

    return fallbackTranscriptChunks?.length
        ? fallbackTranscriptChunks
        : undefined
}

function buildCompactMediaEntries(params: {
    entity: MaybeContentEntity
    chunks: CanonicalChunkSpec[]
    transcriptChunks?: string[]
}): SearchContentLlmReadyMedia[] | undefined {
    if (!COMPACT_SEARCH_SCHEMA_BY_TYPE[params.entity.type].includeMedia) {
        return undefined
    }

    const result: SearchContentLlmReadyMedia[] = []
    const entityRecord = getEntityRecord(params.entity)
    const entityMedia = Array.isArray(entityRecord.media)
        ? (entityRecord.media as MediaEntry[])
        : []

    if (params.entity.type === 'image') {
        const imageDescription = buildImageDescription(
            params.entity,
            params.chunks,
        )
        const originalUrl = toTrimmedString(
            (params.entity as ImageContentEntity).original_url,
        )
        result.push({
            type: 'image',
            ...(imageDescription ? { imageDescription } : {}),
            ...(originalUrl ? { assetUrls: [originalUrl] } : {}),
        })
    }

    const hasMultipleVideos =
        entityMedia.filter(
            (entry) => entry.type === 'video' || entry.type === 'youtube',
        ).length > 1
    const entityTranscriptChunks = hasMultipleVideos
        ? undefined
        : params.transcriptChunks

    for (const mediaEntry of entityMedia) {
        if (
            mediaEntry.type === 'image' ||
            mediaEntry.type === 'avatar' ||
            mediaEntry.type === 'banner'
        ) {
            const imageDescription = buildMediaImageDescription(
                mediaEntry,
                params.entity,
            )
            const originalUrl = toTrimmedString(mediaEntry.original_url)
            result.push({
                type: mediaEntry.type,
                ...(imageDescription ? { imageDescription } : {}),
                ...(originalUrl ? { assetUrls: [originalUrl] } : {}),
            })
            continue
        }

        if (mediaEntry.type === 'video') {
            const transcriptChunks = buildVideoMediaTranscriptChunks(
                mediaEntry,
                entityTranscriptChunks,
            )
            if (!transcriptChunks?.length) {
                continue
            }

            result.push({
                type: mediaEntry.type,
                transcriptChunks,
            })
            continue
        }

        if (mediaEntry.type === 'youtube') {
            if (!entityTranscriptChunks?.length) {
                continue
            }

            result.push({
                type: mediaEntry.type,
                transcriptChunks: entityTranscriptChunks,
            })
        }
    }

    return result.length > 0 ? result : undefined
}

function buildCanonicalContentText(
    entity: MaybeContentEntity,
    chunks: CanonicalChunkSpec[],
): string | undefined {
    if (entity.type === 'web' || entity.type === 'pdf') {
        const markdown = formatWebMarkdown(chunks)
        if (markdown.length > 0) {
            return markdown
        }

        if (typeof entity.html === 'string' && entity.html.trim().length > 0) {
            return extractTextFromHtml(entity.html)
        }
    }

    if (entity.type === 'chatThread') {
        const messages = extractChatThreadEmbeddingTexts(
            (entity as ChatThreadEntity).messages ?? [],
        )

        if (messages.length > 0) {
            return messages
                .map((message, index) => `Message ${index + 1}: ${message}`)
                .join('\n\n')
        }
    }

    const chunkText = dedupeStrings(
        chunks
            .filter(
                (chunk) => !CONTENT_CHUNK_ROLES_TO_SKIP.has(chunk.chunkRole),
            )
            .map((chunk) => chunk.text),
    ).join('\n\n')

    if (chunkText.length > 0) {
        return chunkText
    }

    const directText = dedupeStrings([
        toTrimmedString(entity.text),
        toTrimmedString(entity.description),
        toTrimmedString(getEntityRecord(entity).title),
    ]).join('\n\n')

    return directText || undefined
}

function buildCompactText(params: {
    entity: MaybeContentEntity
    chunks: CanonicalChunkSpec[]
    annotationText?: string
}): string {
    if (params.annotationText != null) {
        return params.annotationText
    }

    const canonicalText = buildCanonicalContentText(
        params.entity,
        params.chunks,
    )
    if (canonicalText) {
        return canonicalText
    }

    const imageDescription = buildImageDescription(params.entity, params.chunks)
    if (imageDescription) {
        return imageDescription
    }

    return buildTitle(params.entity) ?? ''
}

type AnnotationBlock =
    | { kind: 'commentary'; text: string }
    | {
          kind: 'reference'
          data: Record<string, string>
      }

function flushCommentaryBlock(
    buffer: string[],
    blocks: AnnotationBlock[],
): void {
    const text = buffer
        .join('')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    if (text.length > 0) {
        blocks.push({ kind: 'commentary', text })
    }
    buffer.length = 0
}

function pickReferenceIds(attrs: Record<string, unknown>): string[] {
    const candidates = [attrs.contentId, attrs.selectorId, attrs.imageId]

    return candidates.flatMap((candidate) => {
        if (typeof candidate !== 'string') {
            return []
        }
        const trimmed = candidate.trim()
        return trimmed.length > 0 ? [trimmed] : []
    })
}

function buildInlineReferenceData(
    entity: MaybeContentEntity,
    entityById: Map<string, ContentEntity>,
): Record<string, string> {
    const data: Record<string, string> = {
        type: entity.type,
    }

    if (typeof entity.url === 'string' && entity.url.trim().length > 0) {
        data.url = entity.url
    }

    const title = toTrimmedString(getEntityRecord(entity).title)
    const text = toTrimmedString(entity.text)
    const description = toTrimmedString(entity.description)

    if (entity.type === 'selector') {
        const selectorType = toTrimmedString(
            getEntityRecord(entity).selector_type,
        )
        if (selectorType) {
            data.selector_type = selectorType
        }

        const timestamp = formatTimestampRange(
            getEntityRecord(entity).start_time,
            getEntityRecord(entity).end_time,
        )
        if (timestamp) {
            data.timestamp = timestamp
        }

        const selectorContent = dedupeStrings([
            toTrimmedString(getEntityRecord(entity).text),
            toTrimmedString(getEntityRecord(entity).quote),
            toTrimmedString(getEntityRecord(entity).description),
        ])[0]
        if (selectorContent) {
            data.content = decodeHTML(selectorContent)
        }

        const targetId = toTrimmedString(getEntityRecord(entity).target_id)
        const target = targetId
            ? (entityById.get(targetId) as MaybeContentEntity | undefined)
            : undefined

        if (target) {
            const targetTitle = toTrimmedString(getEntityRecord(target).title)
            const targetSummary = dedupeStrings([
                toTrimmedString(target.description),
                toTrimmedString(target.text),
            ])[0]

            if (target.url) {
                data.source_url = target.url
            }
            if (targetTitle) {
                data.source_title = targetTitle
            }
            if (targetSummary) {
                data.source_summary = decodeHTML(targetSummary)
            }
        }

        return data
    }

    if (title) {
        data.title = title
    }

    if (
        entity.type === 'twitter' ||
        entity.type === 'reddit' ||
        entity.type === 'linkedin' ||
        entity.type === 'facebook' ||
        entity.type === 'instagram' ||
        entity.type === 'instagramProfile' ||
        entity.type === 'tiktok'
    ) {
        const content = dedupeStrings([text, description, title])[0]
        if (content) {
            data.content = decodeHTML(content)
        }
        return data
    }

    const summary = dedupeStrings([description, text])[0]
    if (summary) {
        data.summary = decodeHTML(summary)
    }

    return data
}

function appendYamlScalar(
    lines: string[],
    indent: number,
    key: string,
    value: string,
): void {
    lines.push(`${'  '.repeat(indent)}${key}: ${JSON.stringify(value)}`)
}

function appendYamlBlock(
    lines: string[],
    indent: number,
    key: string,
    value: string,
): void {
    lines.push(`${'  '.repeat(indent)}${key}: |`)
    for (const line of value.split('\n')) {
        lines.push(`${'  '.repeat(indent + 1)}${line}`)
    }
}

export function buildAnnotationYaml(params: {
    annotation: AnnotationEntity
    resolvedReferenceIds: string[]
    entityById: Map<string, ContentEntity>
    referencesByResultId: ReferencesByResultId
    remainingReplyDepth?: number
}): string {
    const referenceIdSet = new Set(params.resolvedReferenceIds)
    const blocks: AnnotationBlock[] = []
    const commentaryBuffer: string[] = []

    const pushText = (value: string) => {
        if (value.length > 0) {
            commentaryBuffer.push(value)
        }
    }

    const traverse = (node: unknown): void => {
        if (!node) {
            return
        }

        if (Array.isArray(node)) {
            for (const child of node) {
                traverse(child)
            }
            return
        }

        if (typeof node !== 'object') {
            return
        }

        const current = node as {
            attrs?: Record<string, unknown>
            content?: unknown
            text?: unknown
            type?: string
        }

        if (current.type === 'text') {
            pushText(typeof current.text === 'string' ? current.text : '')
            return
        }

        if (current.type === 'hardBreak') {
            pushText('\n')
            return
        }

        if (current.type === 'paragraph' || current.type === 'heading') {
            traverse(current.content)
            pushText('\n\n')
            return
        }

        if (current.type === 'memex-reference') {
            flushCommentaryBlock(commentaryBuffer, blocks)

            const referenceIds = pickReferenceIds(current.attrs ?? {})
            const directReference = referenceIds
                .map((id) => params.entityById.get(id))
                .find((candidate) => candidate != null)
            const entity =
                directReference ??
                (referenceIds.length > 0
                    ? Array.from(referenceIdSet)
                          .map((id) => params.entityById.get(id))
                          .find((candidate) => candidate != null)
                    : undefined)

            if (entity) {
                blocks.push({
                    kind: 'reference',
                    data: buildInlineReferenceData(
                        entity as MaybeContentEntity,
                        params.entityById,
                    ),
                })
            }
            return
        }

        traverse(current.content)
    }

    if (
        params.annotation.content &&
        typeof params.annotation.content === 'object'
    ) {
        traverse(params.annotation.content)
    }

    if (
        blocks.length === 0 &&
        typeof params.annotation.text === 'string' &&
        params.annotation.text.trim().length > 0
    ) {
        blocks.push({
            kind: 'commentary',
            text: params.annotation.text.trim(),
        })
    } else {
        flushCommentaryBlock(commentaryBuffer, blocks)
    }

    const lines = ['annotation:', '  blocks:']

    for (const block of blocks) {
        lines.push('    - kind: ' + block.kind)
        if (block.kind === 'commentary') {
            appendYamlBlock(lines, 3, 'text', block.text)
            continue
        }

        for (const [key, value] of Object.entries(block.data)) {
            if (value.includes('\n')) {
                appendYamlBlock(lines, 3, key, value)
            } else {
                appendYamlScalar(lines, 3, key, value)
            }
        }
    }

    if ((params.remainingReplyDepth ?? 1) > 0) {
        const replies = getReplyAnnotations({
            ownerId: params.annotation.id,
            referencesByResultId: params.referencesByResultId,
            entityById: params.entityById,
        })

        if (replies.length > 0) {
            lines.push('  replies:')
            for (const reply of replies) {
                const replyYaml = buildAnnotationYaml({
                    annotation: reply,
                    resolvedReferenceIds: getNonReplyReferenceIds(
                        params.referencesByResultId[reply.id]?.contentEntityIds,
                    ),
                    entityById: params.entityById,
                    referencesByResultId: params.referencesByResultId,
                    remainingReplyDepth: 0,
                })

                lines.push('    -')
                for (const line of replyYaml.split('\n')) {
                    lines.push(`      ${line}`)
                }
            }
        }
    }

    return lines.join('\n')
}

export function formatLlmReadyEntity(params: {
    entity: MaybeContentEntity
    url: string
    entityById: Map<string, ContentEntity>
    referencesByResultId: ReferencesByResultId
}): SearchContentLlmReadyResult {
    const result: SearchContentLlmReadyResult = {
        contentEntityId: params.entity.id,
        type: params.entity.type,
        url: params.url,
        createdAt: resolveCreatedAt(params.entity.created_at),
        text: '',
    }
    const title = buildTitle(params.entity)
    if (title) {
        result.title = title
    }

    if (params.entity.type === 'annotation') {
        result.text = buildAnnotationYaml({
            annotation: params.entity as AnnotationEntity,
            resolvedReferenceIds: getNonReplyReferenceIds(
                params.referencesByResultId[params.entity.id]?.contentEntityIds,
            ),
            entityById: params.entityById,
            referencesByResultId: params.referencesByResultId,
        })
    }

    return result
}

export function formatLlmReadyContent(params: {
    entity: MaybeContentEntity
    chunks: CanonicalChunkSpec[]
    transcriptChunks?: string[]
    fetchedTranscript?: TranscriptSegment[]
}): Pick<SearchContentLlmReadyResult, 'text' | 'media'> {
    const transcriptChunks =
        params.transcriptChunks ??
        (params.fetchedTranscript?.length
            ? dedupeStrings(
                  clusterTranscript({
                      transcript: params.fetchedTranscript.map((segment) => ({
                          ...segment,
                          start: segment.start ?? segment.offset ?? 0,
                      })),
                      minDuration: 25,
                      maxDuration: 40,
                  }).map((segment) => segment.text),
              )
            : undefined)
    const text = buildCompactText(params)
    const media = buildCompactMediaEntries({
        entity: params.entity,
        chunks: params.chunks,
        transcriptChunks,
    })
    return { text, ...(media ? { media } : {}) }
}
