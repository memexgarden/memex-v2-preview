import type {
    AnnotationEntity,
    ContentEntity,
    RedditContentEntity,
    SelectorEntity,
    SubredditContentEntity,
    TweetContentEntity,
    TwitterProfileContentEntity,
} from '@app/common/features/page-interactions/types'
import { getReferencedContentEntityUrl } from '@/utils/page-interactions'
import { compileReferenceText } from '@app/common/features/annotations/util/compile-annotation-text'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import { getPublicImageUrl } from '@/utils/image-url'
import { normalizeLoadedContentEntity } from '@/ui-scripts/content-entity-cache'
import {
    getEntityShareTitle,
    resolveEntityFromCache,
} from '@/utils/content-entity'
import type { SearchResultEntity } from '@/features/search/types'
import type { ClipboardServiceInterface } from '@/services/clipboard'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'

export type AnnotationExportFormat = 'markdown' | 'html' | 'rich-text'

const ANNOTATION_EXPORT_SEPARATOR = '========='

export const getAnnotationExportSeparator = (): string =>
    ANNOTATION_EXPORT_SEPARATOR

export const resolveAnnotationReferenceEntityFromCache = (params: {
    cache: Record<string, ContentEntity>
    annotationId: string
    relatedContentIds?: string[]
}): ContentEntity | undefined => {
    const candidateIds = params.relatedContentIds ?? []

    for (const id of candidateIds) {
        const relatedEntity = resolveEntityFromCache(params.cache, id)
        if (
            relatedEntity &&
            relatedEntity.type !== 'selector' &&
            relatedEntity.type !== 'annotation' &&
            relatedEntity.id !== params.annotationId
        ) {
            return normalizeLoadedContentEntity(relatedEntity)
        }
    }

    for (const id of candidateIds) {
        const relatedEntity = resolveEntityFromCache(params.cache, id)
        if (
            !relatedEntity ||
            relatedEntity.type !== 'selector' ||
            relatedEntity.id === params.annotationId
        ) {
            continue
        }

        const selectorEntity = relatedEntity as SelectorEntity
        const targetEntity =
            selectorEntity.target_entity ??
            resolveEntityFromCache(params.cache, selectorEntity.target_id)

        if (
            targetEntity &&
            targetEntity.type !== 'selector' &&
            targetEntity.type !== 'annotation' &&
            targetEntity.id !== params.annotationId
        ) {
            return normalizeLoadedContentEntity(targetEntity)
        }
    }

    return undefined
}

export const getAnnotationReferenceHeaderText = (
    parentEntity: ContentEntity | undefined,
): string | undefined => {
    if (!parentEntity) {
        return undefined
    }

    if (parentEntity.type === 'twitter' || parentEntity.type === 'reddit') {
        return (
            (
                parentEntity as TweetContentEntity | RedditContentEntity
            ).text?.trim() ||
            (
                parentEntity as TweetContentEntity | RedditContentEntity
            ).title?.trim() ||
            'Referenced post'
        )
    }

    if (parentEntity.type === 'twitterProfile') {
        return (
            (parentEntity as TwitterProfileContentEntity).author_name?.trim() ||
            (
                parentEntity as TwitterProfileContentEntity
            ).author_handle?.trim() ||
            'Referenced profile'
        )
    }

    if (parentEntity.type === 'subreddit') {
        return (
            (parentEntity as SubredditContentEntity).title?.trim() ||
            (parentEntity as SubredditContentEntity).subreddit_name?.trim() ||
            'Referenced subreddit'
        )
    }

    return (
        (parentEntity as ContentEntity & { title?: string; url?: string })
            .title ||
        (parentEntity as ContentEntity & { title?: string; url?: string }).url
    )
}

const collapseWhitespace = (value?: string | null): string | undefined => {
    if (typeof value !== 'string') {
        return undefined
    }

    const collapsed = value.replace(/\s+/g, ' ').trim()
    return collapsed.length > 0 ? collapsed : undefined
}

const quoteCopyLine = (value?: string | null): string | undefined => {
    const normalized = collapseWhitespace(value)
    return normalized ? `"${normalized}"` : undefined
}

const formatSelectorCopyLine = (params: {
    selector: SelectorEntity
    contentEntitiesById: Record<string, ContentEntity>
}): string | undefined => {
    const { selector, contentEntitiesById } = params
    const selectorType = selector.selector_type as string

    if (
        selectorType === 'media_range' ||
        selectorType === 'youtube-range-selector' ||
        selectorType === 'transcript-segment' ||
        selectorType === 'youtube-segment' ||
        selectorType === 'video_transcript' ||
        selectorType === 'video_screenshot'
    ) {
        const timestamp =
            'start_time' in selector && typeof selector.start_time === 'number'
                ? formatSecondsToHHMMSS(selector.start_time)
                : undefined
        const bodyText = collapseWhitespace(
            'text' in selector
                ? selector.text
                : 'description' in selector
                  ? selector.description
                  : undefined,
        )

        return quoteCopyLine([timestamp, bodyText].filter(Boolean).join(' - '))
    }

    const referenceText =
        selector.selector_type === 'text_chunk' ||
        selector.selector_type === 'text_selector'
            ? selector.quote
            : compileReferenceText(
                  selector as unknown as Record<string, unknown>,
                  contentEntitiesById as unknown as Record<string, unknown>,
              )

    return quoteCopyLine(referenceText)
}

const formatContentReferenceCopyLine = (params: {
    entity: ContentEntity
    runtimeConfig: ImageUrlRuntimeConfig
    userId?: string
    getParentEntity: (id: string) => ContentEntity | undefined
    getRelatedContentIds?: (id: string) => string[] | undefined
}): string | undefined => {
    const referenceUrl =
        getReferencedContentEntityUrl(params.entity, params.runtimeConfig, {
            userId: params.userId,
            getPublicImageUrl,
            getParentEntity: params.getParentEntity,
            getRelatedContentIds: params.getRelatedContentIds,
        }) ?? null
    const referenceTitle =
        collapseWhitespace(getAnnotationReferenceHeaderText(params.entity)) ??
        collapseWhitespace(
            getEntityShareTitle(params.entity as SearchResultEntity),
        )

    return quoteCopyLine(
        [referenceTitle, referenceUrl].filter(Boolean).join(' - '),
    )
}

const getReferenceIdFromJsonNode = (node?: JSONContent): string | undefined => {
    if (
        !node ||
        (node.type !== 'memex-reference' &&
            node.type !== 'memex-inline-reference' &&
            node.type !== 'memex-block-reference') ||
        !node.attrs ||
        typeof node.attrs !== 'object'
    ) {
        return undefined
    }

    const attrs = node.attrs as Record<string, unknown>
    const referenceId = attrs.contentId ?? attrs.selectorId ?? attrs.imageId

    return typeof referenceId === 'string' && referenceId.trim().length > 0
        ? referenceId
        : undefined
}

const formatAnnotationReferenceCopyLine = (params: {
    referenceId: string
    runtimeConfig: ImageUrlRuntimeConfig
    contentEntitiesById: Record<string, ContentEntity>
    userId?: string
    getParentEntity: (id: string) => ContentEntity | undefined
    getRelatedContentIds?: (id: string) => string[] | undefined
}): string => {
    const relatedEntity = resolveEntityFromCache(
        params.contentEntitiesById,
        params.referenceId,
    )

    if (!relatedEntity || relatedEntity.type === 'annotation') {
        return ''
    }

    return relatedEntity.type === 'selector'
        ? (formatSelectorCopyLine({
              selector: relatedEntity as SelectorEntity,
              contentEntitiesById: params.contentEntitiesById,
          }) ?? '')
        : (formatContentReferenceCopyLine({
              entity: relatedEntity,
              runtimeConfig: params.runtimeConfig,
              userId: params.userId,
              getParentEntity: params.getParentEntity,
              getRelatedContentIds: params.getRelatedContentIds,
          }) ?? '')
}

const renderAnnotationCopyBlock = (params: {
    node: JSONContent
    runtimeConfig: ImageUrlRuntimeConfig
    contentEntitiesById: Record<string, ContentEntity>
    userId?: string
    getParentEntity: (id: string) => ContentEntity | undefined
    getRelatedContentIds?: (id: string) => string[] | undefined
}): string[] => {
    const { node } = params

    if (node.type === 'text') {
        return [node.text ?? '']
    }

    if (node.type === 'hardBreak') {
        return ['\n']
    }

    const referenceId = getReferenceIdFromJsonNode(node)
    if (referenceId) {
        return [
            formatAnnotationReferenceCopyLine({
                referenceId,
                runtimeConfig: params.runtimeConfig,
                contentEntitiesById: params.contentEntitiesById,
                userId: params.userId,
                getParentEntity: params.getParentEntity,
                getRelatedContentIds: params.getRelatedContentIds,
            }),
        ]
    }

    if (
        node.type === 'bulletList' ||
        node.type === 'orderedList' ||
        node.type === 'doc'
    ) {
        return (node.content ?? []).flatMap((child) =>
            renderAnnotationCopyBlock({
                ...params,
                node: child,
            }),
        )
    }

    if (node.type === 'listItem') {
        return [
            renderInlineAnnotationCopyContent({
                content: node.content ?? [],
                runtimeConfig: params.runtimeConfig,
                contentEntitiesById: params.contentEntitiesById,
                userId: params.userId,
                getParentEntity: params.getParentEntity,
                getRelatedContentIds: params.getRelatedContentIds,
            }),
        ]
    }

    return [
        renderInlineAnnotationCopyContent({
            content: node.content ?? [],
            runtimeConfig: params.runtimeConfig,
            contentEntitiesById: params.contentEntitiesById,
            userId: params.userId,
            getParentEntity: params.getParentEntity,
            getRelatedContentIds: params.getRelatedContentIds,
        }),
    ]
}

const renderInlineAnnotationCopyContent = (params: {
    content: JSONContent[]
    runtimeConfig: ImageUrlRuntimeConfig
    contentEntitiesById: Record<string, ContentEntity>
    userId?: string
    getParentEntity: (id: string) => ContentEntity | undefined
    getRelatedContentIds?: (id: string) => string[] | undefined
}): string =>
    params.content
        .flatMap((child) =>
            renderAnnotationCopyBlock({
                ...params,
                node: child,
            }),
        )
        .join('')

const buildAnnotationCopyBodyLines = (params: {
    annotationContent: JSONContent
    runtimeConfig: ImageUrlRuntimeConfig
    contentEntitiesById: Record<string, ContentEntity>
    userId?: string
    getParentEntity: (id: string) => ContentEntity | undefined
    getRelatedContentIds?: (id: string) => string[] | undefined
}): string[] =>
    renderAnnotationCopyBlock({
        node: params.annotationContent,
        runtimeConfig: params.runtimeConfig,
        contentEntitiesById: params.contentEntitiesById,
        userId: params.userId,
        getParentEntity: params.getParentEntity,
        getRelatedContentIds: params.getRelatedContentIds,
    })
        .flatMap((line) => line.split('\n'))
        .map((line) => collapseWhitespace(line))
        .filter((line): line is string => line != null && line.length > 0)

export const buildAnnotationCopyText = (params: {
    entity: AnnotationEntity
    runtimeConfig: ImageUrlRuntimeConfig
    contentEntitiesById: Record<string, ContentEntity>
    relatedContentIds?: string[]
    userId?: string
    getParentEntity: (id: string) => ContentEntity | undefined
    getRelatedContentIds?: (id: string) => string[] | undefined
}): string | null => {
    const parentEntity = resolveAnnotationReferenceEntityFromCache({
        cache: params.contentEntitiesById,
        annotationId: params.entity.id,
        relatedContentIds: params.relatedContentIds,
    })
    const parentHeader =
        collapseWhitespace(getAnnotationReferenceHeaderText(parentEntity)) ??
        (parentEntity
            ? collapseWhitespace(
                  getEntityShareTitle(parentEntity as SearchResultEntity),
              )
            : undefined)
    const parentUrl = parentEntity
        ? (getReferencedContentEntityUrl(parentEntity, params.runtimeConfig, {
              userId: params.userId,
              getPublicImageUrl,
              getParentEntity: params.getParentEntity,
              getRelatedContentIds: params.getRelatedContentIds,
          }) ?? null)
        : null

    const bodyLines = buildAnnotationCopyBodyLines({
        annotationContent: params.entity.content,
        runtimeConfig: params.runtimeConfig,
        contentEntitiesById: params.contentEntitiesById,
        userId: params.userId,
        getParentEntity: params.getParentEntity,
        getRelatedContentIds: params.getRelatedContentIds,
    })

    const exportLines = [parentHeader, parentUrl, ...bodyLines].filter(
        (line): line is string => line != null && line.length > 0,
    )

    return exportLines.length > 0 ? exportLines.join('\n') : null
}

export const buildAnnotationsMarkdownExport = (
    blocks: string[],
): string | null => {
    const nonEmptyBlocks = blocks.filter((block) => block.trim().length > 0)
    return nonEmptyBlocks.length > 0
        ? nonEmptyBlocks.join(`\n\n${ANNOTATION_EXPORT_SEPARATOR}\n\n`)
        : null
}

const escapeHtml = (value: string): string =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')

export const buildAnnotationsHtmlExport = (blocks: string[]): string | null => {
    const nonEmptyBlocks = blocks.filter((block) => block.trim().length > 0)
    if (nonEmptyBlocks.length === 0) {
        return null
    }

    return nonEmptyBlocks
        .map((block) =>
            block
                .split('\n')
                .map((line) => `<p>${escapeHtml(line)}</p>`)
                .join(''),
        )
        .join(`<p>${ANNOTATION_EXPORT_SEPARATOR}</p>`)
}

export const copyAnnotationExportToClipboard = async (params: {
    format: AnnotationExportFormat
    markdown: string
    html: string
    clipboardService: ClipboardServiceInterface
}): Promise<void> => {
    if (params.format === 'rich-text') {
        await params.clipboardService.copyRichContent(
            {
                html: params.html,
                plainText: params.markdown,
            },
            { fallbackText: params.markdown },
        )
        return
    }

    await params.clipboardService.copyText(
        params.format === 'html' ? params.html : params.markdown,
    )
}
