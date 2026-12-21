import {
    detectContentType,
    getContentIdForUrl,
} from '@app/common/features/page-interactions/utils'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import type { Json } from '@app/common/storage/database.types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { extractTextFromTiptapJSON } from '@app/common/features/annotations/util/extract-text-from-tiptap'
import { getSchema } from '@tiptap/core'
import { Image } from '@tiptap/extension-image'
import { DOMParser as ProseMirrorDOMParser } from '@tiptap/pm/model'
import { StarterKit } from '@tiptap/starter-kit'
import { parseHTML } from 'linkedom'
import {
    hasAnnotationImages,
    prepareAnnotationImageHtml,
    replaceAnnotationImageNodes,
} from './annotation-images'
import type { MemexV1AnnotationImage } from './contracts'
import {
    isSharedContentType,
    mapExternalAnnotationContentIdDeterministic,
    mapExternalSelectorContentIdDeterministic,
    mapPdfContentIdDeterministic,
    mapSharedContentIdDeterministic,
    mapUserLibraryIdDeterministic,
    mapUserOwnedContentIdDeterministic,
    normalizePdfFingerprint,
} from '@app/common/features/page-interactions/id-policy'

import {
    MEMEX_V1_FIREBASE_PROJECT_ID,
    type MemexV1Document,
    type MemexV1DryRunReport,
    type MemexV1ProjectedAnnotation,
    type MemexV1ProjectedContent,
    type MemexV1ProjectedTag,
    type MemexV1Projection,
    type MemexV1SourceSnapshot,
} from './contracts'

const MEMEX_V1_TIPTAP_HTML_PARSER = ProseMirrorDOMParser.fromSchema(
    getSchema([StarterKit, Image]),
)

function increment(target: Record<string, number>, key: string): void {
    target[key] = (target[key] ?? 0) + 1
}

import { sourceTimestamp } from './projection-timestamp'

function stringValue(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null
}

function entityDocuments(documents: MemexV1Document[]): MemexV1Document[] {
    return documents.filter((document) => document.data.collection == null)
}

function usableUrl(value: unknown): string | null {
    const candidate = stringValue(value)
    if (!candidate) return null
    try {
        const parsed = new URL(candidate)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
            ? parsed.toString()
            : null
    } catch {
        return null
    }
}

function selectContentUrl(
    metadata: MemexV1Document,
    locators: readonly MemexV1Document[],
): {
    url: string
    locator: MemexV1Document | null
    pdfSourceUploadId: string | null
} | null {
    const validLocators = locators
        .filter(
            (locator) =>
                locator.data.valid !== false &&
                stringValue(locator.data.personalContentMetadata) ===
                    metadata.id,
        )
        .sort((left, right) => {
            const leftScore =
                (left.data.primary === true ? 4 : 0) +
                (left.data.locationType === 'remote' ? 2 : 0) +
                (left.data.locationScheme === 'normalized-url-v1' ? 1 : 0)
            const rightScore =
                (right.data.primary === true ? 4 : 0) +
                (right.data.locationType === 'remote' ? 2 : 0) +
                (right.data.locationScheme === 'normalized-url-v1' ? 1 : 0)
            return rightScore - leftScore
        })
    const pdfLocator = validLocators.find(
        (locator) =>
            locator.data.format === 'pdf' &&
            stringValue(locator.data.fingerprint) != null,
    )
    if (pdfLocator) {
        const storedPdfUploadId = validLocators
            .filter(
                (locator) =>
                    locator.data.format === 'pdf' &&
                    locator.data.locationScheme === 'upload-storage-v1',
            )
            .map((locator) => stringValue(locator.data.location))
            .find((uploadId): uploadId is string => uploadId != null)
        const originalRemoteUrl = validLocators
            .filter(
                (locator) =>
                    locator.data.format === 'pdf' &&
                    locator.data.locationType === 'remote',
            )
            .map(
                (locator) =>
                    usableUrl(locator.data.originalLocation) ??
                    usableUrl(locator.data.location),
            )
            .find(
                (url): url is string =>
                    url != null && new URL(url).hostname !== 'memex.cloud',
            )
        if (originalRemoteUrl) {
            return {
                url: originalRemoteUrl,
                locator: pdfLocator,
                pdfSourceUploadId: null,
            }
        }
        if (storedPdfUploadId) {
            const originalLocalUrl = validLocators
                .filter(
                    (locator) =>
                        locator.data.format === 'pdf' &&
                        locator.data.locationScheme === 'upload-storage-v1',
                )
                .map((locator) => stringValue(locator.data.originalLocation))
                .find(
                    (url): url is string =>
                        url != null &&
                        (url.startsWith('file:') || url.startsWith('blob:')),
                )
            return {
                url:
                    originalLocalUrl ??
                    `file:///memex-v1/${encodeURIComponent(metadata.id)}.pdf`,
                locator: pdfLocator,
                pdfSourceUploadId: storedPdfUploadId,
            }
        }
    }
    const canonicalUrl = usableUrl(metadata.data.canonicalUrl)
    if (canonicalUrl) {
        return {
            url: canonicalUrl,
            locator: validLocators[0] ?? null,
            pdfSourceUploadId: null,
        }
    }
    for (const locator of validLocators) {
        const url =
            usableUrl(locator.data.location) ??
            usableUrl(locator.data.originalLocation)
        if (url) return { url, locator, pdfSourceUploadId: null }
    }
    return null
}

async function projectContent(params: {
    destinationUserId: string
    metadata: MemexV1Document
    locators: readonly MemexV1Document[]
}): Promise<MemexV1ProjectedContent | null> {
    const selected = selectContentUrl(params.metadata, params.locators)
    if (!selected) return null

    const url = selected.url
    let sourceContentType = detectContentType(url)
    if (selected.locator?.data.format === 'pdf') sourceContentType = 'pdf'
    const contentType = sourceContentType
    let externalId = getContentIdForUrl(url)
    let contentId: string
    if (contentType === 'pdf') {
        const fingerprint = stringValue(selected.locator?.data.fingerprint)
        if (!fingerprint) return null
        externalId = normalizePdfFingerprint(fingerprint)
        contentId = await mapPdfContentIdDeterministic({
            fingerprint: externalId,
        })
    } else if (isSharedContentType(contentType)) {
        contentId = await mapSharedContentIdDeterministic({
            type: contentType,
            externalId,
        })
    } else if (contentType === 'web' || contentType === 'substack') {
        contentId = await mapUserOwnedContentIdDeterministic({
            userId: params.destinationUserId,
            type: contentType,
            externalId,
        })
    } else {
        contentId = await mapExternalAnnotationContentIdDeterministic({
            externalId: `memex-v1:${params.destinationUserId}:content:${params.metadata.id}`,
        })
    }
    const libraryId =
        isSharedContentType(contentType) || contentType === 'pdf'
            ? await mapUserLibraryIdDeterministic({
                  userId: params.destinationUserId,
                  contentId,
              })
            : contentId
    const sourceCreatedAt = sourceTimestamp(
        params.metadata.data.createdWhen,
        params.metadata.createTime,
    )
    const sourceUpdatedAt = sourceTimestamp(
        params.metadata.data.updatedWhen,
        params.metadata.updateTime ?? params.metadata.createTime,
    )
    return {
        sourceId: params.metadata.id,
        sourcePath: params.metadata.path,
        sourceCreatedAt,
        sourceUpdatedAt,
        url,
        normalizedUrl: normalizeUrl(url),
        sourceContentType,
        contentType,
        externalId,
        contentId,
        libraryId,
        title: stringValue(params.metadata.data.title),
        description: stringValue(params.metadata.data.description),
        imageUrl: stringValue(params.metadata.data.previewImageUrl),
        pdfSourceUploadId: selected.pdfSourceUploadId,
    }
}

function tiptapTextDocument(text: string | null): Json {
    return {
        type: 'doc',
        content: text
            ? [
                  {
                      type: 'paragraph',
                      content: [{ type: 'text', text }],
                  },
              ]
            : [],
    }
}

function tiptapHtmlDocument(html: string): JSONContent {
    const { document } = parseHTML(`<html><body>${html}</body></html>`)
    return MEMEX_V1_TIPTAP_HTML_PARSER.parse(
        document.body as unknown as Node,
    ).toJSON()
}

function semanticText(content: JSONContent): string | null {
    return stringValue(extractTextFromTiptapJSON({ content }))
}

function memexReferenceDocument(params: {
    selectorId: string
    noteContent: JSONContent | null
}): Json {
    return {
        type: 'doc',
        content: [
            {
                type: 'memex-reference',
                attrs: { contentId: params.selectorId },
            },
            ...(params.noteContent?.content ?? []),
        ] as Json,
    }
}

function parseSelector(value: unknown): Json | null {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as Json
    }
    if (typeof value !== 'string' || !value.trim()) return null
    try {
        const parsed = JSON.parse(value)
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Json)
            : null
    } catch {
        return null
    }
}

function jsonObject(
    value: Json | null | undefined,
): { [key: string]: Json | undefined } | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : null
}

function buildTextSelectorMetadata(
    sourceSelector: Json | null,
    formattedBody: string | null,
    sourceId: string,
): { metadata: Json; quote: string | null } {
    const source = jsonObject(sourceSelector)
    const descriptor = jsonObject(source?.descriptor)
    const selectors = Array.isArray(descriptor?.content)
        ? descriptor.content
        : []
    const selectorByType = new Map(
        selectors.flatMap((selector) => {
            const object = jsonObject(selector)
            return typeof object?.type === 'string'
                ? [[object.type, object] as const]
                : []
        }),
    )
    const quoteSelector = selectorByType.get('TextQuoteSelector')
    const positionSelector = selectorByType.get('TextPositionSelector')
    const sourceQuote =
        typeof source?.quote === 'string' ? source.quote.trim() : ''
    const exactQuote = stringValue(quoteSelector?.exact)
    const formattedContent = formattedBody
        ? tiptapHtmlDocument(formattedBody)
        : null
    const formattedText = formattedContent
        ? semanticText(formattedContent)
        : null
    const sourceQuoteContent = sourceQuote
        ? tiptapHtmlDocument(sourceQuote)
        : null
    const quote =
        exactQuote ??
        formattedText ??
        (sourceQuoteContent ? semanticText(sourceQuoteContent) : null)
    const content: Json =
        formattedContent && formattedText
            ? (formattedContent as Json)
            : quote
              ? tiptapTextDocument(quote)
              : tiptapTextDocument(null)
    return {
        quote,
        metadata: {
            selector_type: 'text_selector',
            quote: quote ?? '',
            content: replaceAnnotationImageNodes(
                content as JSONContent,
            ) as Json,
            prefix:
                typeof quoteSelector?.prefix === 'string'
                    ? quoteSelector.prefix
                    : undefined,
            suffix:
                typeof quoteSelector?.suffix === 'string'
                    ? quoteSelector.suffix
                    : undefined,
            start:
                typeof positionSelector?.start === 'number'
                    ? positionSelector.start
                    : undefined,
            end:
                typeof positionSelector?.end === 'number'
                    ? positionSelector.end
                    : undefined,
            position: descriptor
                ? {
                      strategy: descriptor.strategy,
                      selectors: descriptor.content,
                  }
                : undefined,
            migration_source: {
                project_id: MEMEX_V1_FIREBASE_PROJECT_ID,
                collection: 'personalAnnotationSelector',
                source_id: sourceId,
                source_selector: sourceSelector,
            },
        },
    }
}

export async function projectMemexV1Snapshot(params: {
    snapshot: MemexV1SourceSnapshot
    destinationUserId: string
}): Promise<MemexV1Projection> {
    if (params.snapshot.projectId !== MEMEX_V1_FIREBASE_PROJECT_ID) {
        throw new Error('Refusing to project a non-V1 Firebase snapshot')
    }
    const skipped: Record<string, number> = {}
    const metadataDocs = entityDocuments(
        params.snapshot.documentsByCollection.personalContentMetadata,
    )
    const locatorDocs = entityDocuments(
        params.snapshot.documentsByCollection.personalContentLocator,
    )
    const locatorsByMetadataId = new Map<string, MemexV1Document[]>()
    for (const locator of locatorDocs) {
        const metadataId = stringValue(locator.data.personalContentMetadata)
        if (!metadataId) continue
        const locators = locatorsByMetadataId.get(metadataId) ?? []
        locators.push(locator)
        locatorsByMetadataId.set(metadataId, locators)
    }
    const content = (
        await Promise.all(
            metadataDocs.map((metadata) =>
                projectContent({
                    destinationUserId: params.destinationUserId,
                    metadata,
                    locators: locatorsByMetadataId.get(metadata.id) ?? [],
                }),
            ),
        )
    ).filter((item): item is MemexV1ProjectedContent => {
        if (!item) increment(skipped, 'content_without_usable_locator')
        return item != null
    })
    const contentBySourceId = new Map(
        content.map((item) => [item.sourceId, item]),
    )

    const tagDocs = entityDocuments(
        params.snapshot.documentsByCollection.personalTag,
    )
    const listDocs = entityDocuments(
        params.snapshot.documentsByCollection.personalList,
    )
    const tags: MemexV1ProjectedTag[] = []
    const tagBySourceId = new Map<string, MemexV1ProjectedTag>()
    for (const [kind, documents] of [
        ['tag', tagDocs],
        ['list', listDocs],
    ] as const) {
        for (const document of documents) {
            const name = stringValue(document.data.name)
            if (!name) {
                increment(skipped, `${kind}_without_name`)
                continue
            }
            const tag: MemexV1ProjectedTag = {
                sourceId: document.id,
                id: await mapExternalAnnotationContentIdDeterministic({
                    externalId: `memex-v1:${params.destinationUserId}:${kind}:${document.id}`,
                }),
                name,
                kind,
                createdAt: sourceTimestamp(
                    document.data.createdWhen,
                    document.createTime,
                ),
                updatedAt: sourceTimestamp(
                    document.data.updatedWhen,
                    document.updateTime ?? document.createTime,
                ),
            }
            tags.push(tag)
            tagBySourceId.set(`${kind}:${document.id}`, tag)
        }
    }

    const contentTagRelationships: MemexV1Projection['contentTagRelationships'] =
        []
    const annotationTagSourcePairs: Array<{
        annotationSourceId: string
        tagId: string
    }> = []
    for (const document of params.snapshot.documentsByCollection
        .personalTagConnection) {
        const sourceTagId = stringValue(document.data.personalTag)
        const targetCollection = stringValue(document.data.collection)
        const targetSourceId = stringValue(document.data.objectId)
        if (!sourceTagId || !targetCollection || !targetSourceId) continue
        const tag = tagBySourceId.get(`tag:${sourceTagId}`)
        if (!tag) {
            increment(skipped, 'tag_connection_without_tag')
            continue
        }
        if (targetCollection === 'personalContentMetadata') {
            const target = contentBySourceId.get(targetSourceId)
            if (!target) {
                increment(skipped, 'tag_connection_without_content')
                continue
            }
            contentTagRelationships.push({
                contentSourceId: targetSourceId,
                libraryId: target.libraryId,
                contentId: target.contentId,
                tagId: tag.id,
            })
        } else if (targetCollection === 'personalAnnotation') {
            annotationTagSourcePairs.push({
                annotationSourceId: targetSourceId,
                tagId: tag.id,
            })
        }
    }

    for (const entry of entityDocuments(
        params.snapshot.documentsByCollection.personalListEntry,
    )) {
        const contentTarget = contentBySourceId.get(
            stringValue(entry.data.personalContentMetadata) ?? '',
        )
        const listTag = tagBySourceId.get(
            `list:${stringValue(entry.data.personalList) ?? ''}`,
        )
        if (!contentTarget || !listTag) {
            increment(skipped, 'list_entry_without_resolved_target')
            continue
        }
        contentTagRelationships.push({
            contentSourceId: contentTarget.sourceId,
            libraryId: contentTarget.libraryId,
            contentId: contentTarget.contentId,
            tagId: listTag.id,
        })
    }

    const selectorByAnnotationSourceId = new Map<string, MemexV1Document>()
    for (const selector of entityDocuments(
        params.snapshot.documentsByCollection.personalAnnotationSelector,
    )) {
        const annotationSourceId = stringValue(selector.data.personalAnnotation)
        if (
            annotationSourceId &&
            !selectorByAnnotationSourceId.has(annotationSourceId)
        ) {
            selectorByAnnotationSourceId.set(annotationSourceId, selector)
        }
    }
    const annotations: MemexV1ProjectedAnnotation[] = []
    const skippedAnnotationIds: MemexV1Projection['skippedAnnotationIds'] = []
    for (const annotation of entityDocuments(
        params.snapshot.documentsByCollection.personalAnnotation,
    )) {
        const parent = contentBySourceId.get(
            stringValue(annotation.data.personalContentMetadata) ?? '',
        )
        if (!parent) {
            increment(skipped, 'annotation_without_resolved_parent')
            continue
        }
        const sourceIdentity = `memex-v1:${params.destinationUserId}:annotation:${annotation.id}`
        const id = await mapExternalAnnotationContentIdDeterministic({
            externalId: sourceIdentity,
        })
        const selectorDoc = selectorByAnnotationSourceId.get(annotation.id)
        const rawSelector = parseSelector(selectorDoc?.data.selector)
        const images: MemexV1AnnotationImage[] = []
        const prepareHtml = (html: string | null) =>
            prepareAnnotationImageHtml({
                html,
                userId: params.destinationUserId,
                annotationSourceId: annotation.id,
                parentUrl: parent.url,
                images,
            })
        const body = await prepareHtml(stringValue(annotation.data.body))
        const comment = await prepareHtml(stringValue(annotation.data.comment))
        const selectorId = selectorDoc
            ? await mapExternalSelectorContentIdDeterministic({
                  externalId: sourceIdentity,
              })
            : null
        const selectorProjection = selectorDoc
            ? buildTextSelectorMetadata(rawSelector, body, selectorDoc.id)
            : null
        const selector =
            selectorId && selectorProjection?.quote
                ? {
                      id: selectorId,
                      metadata: selectorProjection.metadata,
                  }
                : null
        const bodyContent = !selector && body ? tiptapHtmlDocument(body) : null
        const bodyText = bodyContent ? semanticText(bodyContent) : null
        const commentContent = comment ? tiptapHtmlDocument(comment) : null
        const commentText = commentContent ? semanticText(commentContent) : null
        const note = commentText ?? (selector ? null : bodyText)
        if (
            !selector &&
            !note &&
            !hasAnnotationImages(bodyContent) &&
            !hasAnnotationImages(commentContent)
        ) {
            increment(skipped, 'annotation_without_semantic_content')
            skippedAnnotationIds.push({ annotationId: id, selectorId })
            continue
        }
        const text = note ?? selectorProjection?.quote ?? ''
        const noteContent =
            commentContent &&
            (commentText || hasAnnotationImages(commentContent))
                ? commentContent
                : null
        const content = selector
            ? memexReferenceDocument({ selectorId: selector.id, noteContent })
            : {
                  type: 'doc',
                  content: [
                      ...(bodyContent &&
                      (!noteContent || hasAnnotationImages(bodyContent))
                          ? (bodyContent.content ?? [])
                          : []),
                      ...(noteContent?.content ?? []),
                  ],
              }
        annotations.push({
            sourceId: annotation.id,
            externalId: sourceIdentity,
            id,
            libraryId: id,
            parentContentId: parent.contentId,
            parentLibraryId: parent.libraryId,
            createdAt: sourceTimestamp(
                annotation.data.createdWhen,
                annotation.createTime,
            ),
            updatedAt: sourceTimestamp(
                annotation.data.updatedWhen,
                annotation.updateTime ?? annotation.createTime,
            ),
            body,
            comment,
            text,
            content: replaceAnnotationImageNodes(
                content as JSONContent,
            ) as Json,
            images,
            selector,
        })
    }
    const annotationBySourceId = new Map(
        annotations.map((annotation) => [annotation.sourceId, annotation]),
    )
    const annotationTagRelationships: MemexV1Projection['annotationTagRelationships'] =
        annotationTagSourcePairs.flatMap((pair) => {
            const annotation = annotationBySourceId.get(pair.annotationSourceId)
            if (!annotation) {
                increment(skipped, 'annotation_tag_without_annotation')
                return []
            }
            return [
                {
                    annotationSourceId: pair.annotationSourceId,
                    annotationId: annotation.id,
                    tagId: pair.tagId,
                },
            ]
        })
    for (const entry of entityDocuments(
        params.snapshot.documentsByCollection.personalAnnotationListEntry,
    )) {
        const annotation = annotationBySourceId.get(
            stringValue(entry.data.personalAnnotation) ?? '',
        )
        const listTag = tagBySourceId.get(
            `list:${stringValue(entry.data.personalList) ?? ''}`,
        )
        if (!annotation || !listTag) {
            increment(skipped, 'annotation_list_entry_without_resolved_target')
            continue
        }
        annotationTagRelationships.push({
            annotationSourceId: annotation.sourceId,
            annotationId: annotation.id,
            tagId: listTag.id,
        })
    }

    return {
        projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
        legacyFirebaseUid: params.snapshot.legacyFirebaseUid,
        destinationUserId: params.destinationUserId,
        content,
        tags,
        annotations,
        contentTagRelationships,
        annotationTagRelationships,
        skippedAnnotationIds,
        skipped,
        sourceReadCounts: params.snapshot.readCounts,
    }
}

export function selectRepresentativeProjection(
    projection: MemexV1Projection,
    maxPerContentType = 2,
): MemexV1Projection {
    const selectedContent: MemexV1ProjectedContent[] = []
    const selectedSourceIds = new Set<string>()
    const counts = new Map<string, number>()
    const includeContent = (item: MemexV1ProjectedContent): void => {
        if (selectedSourceIds.has(item.sourceId)) return
        selectedContent.push(item)
        selectedSourceIds.add(item.sourceId)
    }
    for (const item of projection.content) {
        const count = counts.get(item.contentType) ?? 0
        if (count >= maxPerContentType) continue
        counts.set(item.contentType, count + 1)
        includeContent(item)
    }
    const contentBySourceId = new Map(
        projection.content.map((item) => [item.sourceId, item]),
    )
    for (const tagKind of ['tag', 'list'] as const) {
        const relationship = projection.contentTagRelationships.find(
            (candidate) =>
                projection.tags.some(
                    (tag) => tag.id === candidate.tagId && tag.kind === tagKind,
                ),
        )
        const item = relationship
            ? contentBySourceId.get(relationship.contentSourceId)
            : null
        if (item) includeContent(item)
    }
    const selectedContentIds = new Set(
        selectedContent.map((item) => item.contentId),
    )
    const selectedAnnotations = projection.annotations
        .filter((annotation) =>
            selectedContentIds.has(annotation.parentContentId),
        )
        .slice(0, 4)
    const selectedAnnotationIds = new Set(
        selectedAnnotations.map((annotation) => annotation.id),
    )
    const contentTagRelationships = projection.contentTagRelationships.filter(
        (relationship) => selectedSourceIds.has(relationship.contentSourceId),
    )
    const annotationTagRelationships =
        projection.annotationTagRelationships.filter((relationship) =>
            selectedAnnotationIds.has(relationship.annotationId),
        )
    const selectedTagIds = new Set([
        ...contentTagRelationships.map((relationship) => relationship.tagId),
        ...annotationTagRelationships.map((relationship) => relationship.tagId),
    ])
    return {
        ...projection,
        content: selectedContent,
        annotations: selectedAnnotations,
        tags: projection.tags.filter((tag) => selectedTagIds.has(tag.id)),
        contentTagRelationships,
        annotationTagRelationships,
    }
}

export function buildMemexV1DryRunReport(
    projection: MemexV1Projection,
): MemexV1DryRunReport {
    const structuralErrors: string[] = []
    const contentIds = new Set(projection.content.map((item) => item.contentId))
    const libraryIds = new Set(projection.content.map((item) => item.libraryId))
    const tagIds = new Set(projection.tags.map((item) => item.id))
    for (const item of projection.content) {
        if (!item.url || !item.normalizedUrl || !item.externalId) {
            structuralErrors.push(`content:${item.sourceId}:missing-identity`)
        }
        if (Date.parse(item.sourceCreatedAt) >= Date.parse('2025-10-01')) {
            structuralErrors.push(`content:${item.sourceId}:not-historical`)
        }
    }
    for (const relationship of projection.contentTagRelationships) {
        if (
            !contentIds.has(relationship.contentId) ||
            !libraryIds.has(relationship.libraryId) ||
            !tagIds.has(relationship.tagId)
        ) {
            structuralErrors.push('content-tag:unresolved-target')
        }
    }
    for (const annotation of projection.annotations) {
        if (!contentIds.has(annotation.parentContentId)) {
            structuralErrors.push(
                `annotation:${annotation.sourceId}:missing-parent`,
            )
        }
        if (annotation.selector) {
            const metadata = jsonObject(annotation.selector.metadata)
            if (
                metadata?.selector_type !== 'text_selector' ||
                typeof metadata.quote !== 'string'
            ) {
                structuralErrors.push(
                    `annotation:${annotation.sourceId}:invalid-selector`,
                )
            }
        }
    }
    const dates = projection.content.map((item) =>
        Date.parse(item.sourceCreatedAt),
    )
    const representativeContentTypes = Object.fromEntries(
        [...new Set(projection.content.map((item) => item.contentType))]
            .sort()
            .map((type) => [
                type,
                projection.content.filter((item) => item.contentType === type)
                    .length,
            ]),
    )
    return {
        sourceProjectId: MEMEX_V1_FIREBASE_PROJECT_ID,
        sourceReadCounts: projection.sourceReadCounts,
        excludedCollectionReadCount: 0,
        projectedCounts: {
            savedByMetadata: projection.content.length,
            content: projection.content.length,
            tags: projection.tags.length,
            annotations: projection.annotations.length,
            contentTagRelationships: projection.contentTagRelationships.length,
            annotationTagRelationships:
                projection.annotationTagRelationships.length,
        },
        representativeContentTypes,
        historicalDateRange:
            dates.length > 0
                ? {
                      min: new Date(Math.min(...dates)).toISOString(),
                      max: new Date(Math.max(...dates)).toISOString(),
                  }
                : null,
        relationshipCoverage: {
            contentTags: projection.contentTagRelationships.some(
                (relationship) =>
                    projection.tags.some(
                        (tag) =>
                            tag.id === relationship.tagId && tag.kind === 'tag',
                    ),
            ),
            listTags: projection.contentTagRelationships.some((relationship) =>
                projection.tags.some(
                    (tag) =>
                        tag.id === relationship.tagId && tag.kind === 'list',
                ),
            ),
            annotations: projection.annotations.length > 0,
            selectors: projection.annotations.some(
                (annotation) => annotation.selector != null,
            ),
        },
        skipped: projection.skipped,
        structuralErrors: [...new Set(structuralErrors)].slice(0, 100),
    }
}
