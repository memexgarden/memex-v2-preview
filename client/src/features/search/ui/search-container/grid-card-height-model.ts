import type {
    AnnotationEntity,
    AudiobookContentEntity,
    BookContentEntity,
    ChatThreadEntity,
    ContentEntity,
    FacebookContentEntity,
    ImageContentEntity,
    InstagramContentEntity,
    InstagramProfileContentEntity,
    LinkedInCompanyContentEntity,
    LinkedInContentEntity,
    LinkedInProfileContentEntity,
    PageEntity,
    PdfContentEntity,
    RedditContentEntity,
    RumbleChannelContentEntity,
    RumbleContentEntity,
    SocialPostMediaEntry,
    SubredditContentEntity,
    SubstackPostEntity,
    SubstackPublicationContentEntity,
    TagEntity,
    TiktokContentEntity,
    TweetContentEntity,
    TweetMediaEntry,
    TwitterProfileContentEntity,
    VideoMediaEntry,
    YoutubeChannelContentEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import {
    getSpecialTagTypeFromTag,
    SPECIAL_TAG_TYPE_TO_NAME,
} from '@app/common/features/page-interactions/constants'
import { normalizeRedditMediaEntries } from '@app/common/features/reddit/utils/media'
import { extractPrimaryTiktokVideoEntry } from '@app/common/features/tiktok/utils/media'
import { normalizeTwitterMediaEntries } from '@app/common/features/twitter/utils/media'
import {
    getYoutubePrimaryThumbnailUrl,
    getYoutubePreferredSummary,
} from '@app/common/features/youtube/utils/media'
import { decodeHTML } from '@app/common/utils/html-utils'
import { normalizeInstagramMediaEntries } from '@/features/instagram/utils/media'
import { splitLatexSegments } from '@/utils/latex-segments'
import { extractSnippetsFromChunkMatches } from '../../utils'
import {
    GRID_RESULT_CARD_TAG_PILL_HEIGHT_PX,
    SHRUNK_TEXT_LINES_WITH_MEDIA,
    SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
} from '../result-cards/constants'
import {
    formatSearchResultDate,
    resolveSearchResultDateValue,
} from '../result-cards/utils/format-search-result-date'
import {
    getPlainTextSegments,
    getPlainTextShownText,
    type PlainTextLinkOptions,
} from '../result-cards/utils/plain-text-segments'
import {
    measureCustomTextBlockHeightPx,
    measureSingleLineTextWidthPx,
    measureTextBodyLayout,
    RESULT_CARD_BODY_LINE_HEIGHT_PX,
    RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    type ResultCardTextBodyLayout,
} from '../result-cards/utils/text-body-layout'
import { getChatThreadPreviewText } from '../utils/safe-content'
import {
    buildLinkedInCompanyDescription,
    describeMarkdownBody,
    estimatePlainTextAnnotationHeight,
} from './grid-card-height-helpers'
import type { SearchResultEntity, SearchSnippet } from './logic'

/**
 * Result of computing a grid result card's height from its data and width.
 * - `exact`: all vertical boxes (chrome, header, text body via pretext, media
 *   aspect ratio / fixed frame, tags) are known from data, so pagination does
 *   not need an offscreen DOM measurement before placing the card.
 * - `estimate`: some part of the card cannot be determined reliably from data
 *   alone (e.g. rich Markdown, LaTeX, annotation references, overrides); the
 *   height is still a strong estimate, and pagination measures only this card.
 */
export type GridCardHeightResult =
    | { kind: 'exact'; heightPx: number }
    | { kind: 'estimate'; heightPx: number; reason: string }

export type GridCardHeightModelContext = {
    cardWidthPx: number
    /** Viewport width in px (used for responsive `sm:` pill/badge heights). */
    viewportWidthPx?: number
    query?: string
    previewMode?: 'chunks' | 'original-content'
    snippets?: SearchSnippet[]
    contentEntitiesById?: Record<string, ContentEntity>
    referencesByContentEntityId?: Record<
        string,
        { contentEntityIds?: readonly unknown[] } | undefined
    >
    tagEntitiesById?: Record<string, TagEntity>
    isLoadingTags?: boolean
    currentUserId?: string
    userId?: string
    hideMetadataFooter?: boolean
    hasCardOverrides?: boolean
    isForceExpanded?: boolean
    isAutoTagging?: boolean
    hasAutoTaggingFailure?: boolean
    isSavingEntity?: boolean
}

const SM_BREAKPOINT_PX = 640
const BODY_FONT = '16px "Cal Sans"'
const TAG_FONT_DESKTOP = '500 14px "Cal Sans"'
const TAG_FONT_MOBILE = '500 16px "Cal Sans"'
const INLINE_DATE_FOOTER_DESKTOP_PX = 30
const INLINE_DATE_FOOTER_MOBILE_PX = 34
const COMPACT_INLINE_DATE_FOOTER_DESKTOP_PX = 32
const COMPACT_INLINE_DATE_FOOTER_MOBILE_PX = 36

// Card frame chrome (verified against ResultCardFrame + HeightStabilizedContent):
// - Without media: Card border (2) + CardPanel p-3 (24) = 26
// - With media & children: CardFrame border (2) + CardPanel p-1 (8) + text-section pt-2 (8) + media-slot pt-3 (12) + media Card border (2) = 32
// - With media & no children: CardFrame border (2) + CardPanel p-1 (8) + media Card border (2) = 12
const FRAME_CHROME_NO_MEDIA_PX = 26
const FRAME_CHROME_WITH_MEDIA_AND_TEXT_PX = 32
const FRAME_CHROME_MEDIA_ONLY_PX = 12
const MEDIA_HORIZONTAL_INSET_PX = 12

// Header chrome heights:
const TITLE_ROW_MARGIN_BOTTOM_PX = 8
const TITLE_ROW_TEXT_HEIGHT_PX = 16
const PDF_TITLE_ICON_HEIGHT_PX = 22
const WEB_METADATA_LINE_MARGIN_BOTTOM_PX = 12
const WEB_METADATA_FAVICON_HEIGHT_PX = 18
const WEB_METADATA_TEXT_HEIGHT_PX = 14
const WEB_TEXT_SECTION_PT_PX = 4
const PDF_CONTENT_GAP_PX = 4
const SOCIAL_AUTHOR_HEADER_WITH_META_PX = 50 // 20 + 2 + 20 + mb-2 (8)
const SOCIAL_AUTHOR_HEADER_NO_META_PX = 40 // 32 (avatar) + mb-2 (8)
// f3-SocialTitle has mt-2 (8px), which collapses with SocialAuthorHeader's mb-2 (8px).
const SOCIAL_TITLE_MARGIN_TOP_PX = 0
const PROFILE_BANNER_GAP_PX = 8
const INSTAGRAM_PROFILE_FOOTER_HEIGHT_PX = 40 // mt-4 (16) + h-6 (24)
const INSTAGRAM_PROFILE_EMPTY_FOOTER_MARGIN_PX = 16 // mt-4 wrapper still mounts even when InstagramProfileFooter returns null
const SUBSTACK_PUB_HEADER_WITH_URL_HEIGHT_PX = 51 // 24 (name) + 3 (gap-0.75) + 24 (url)
const SUBSTACK_PUB_HEADER_NO_URL_HEIGHT_PX = 44 // w-11 h-11 avatar box

// Media heights:
const IMAGE_CARD_FIXED_MEDIA_HEIGHT_PX = 200
const QUOTED_TWEET_LOADING_MIN_HEIGHT_PX = 150
const BOOK_MIN_HEIGHT_PX = 230
const SOCIAL_MEDIA_AND_QUOTE_GAP_PX = 8

// Match snippets & markdown layout constants (match snippet-text-body-layout.ts & markdown-elements.tsx):
const MAX_VISIBLE_MATCH_SNIPPETS = 3
const SNIPPET_HORIZONTAL_PADDING_PX = 24
const SNIPPET_VERTICAL_PADDING_PX = 16
const SNIPPET_GAP_PX = 12

// Tag slot chrome:
// - tags-slot wrapper: media != null ? pb-2 (8) : 0
// - inner flex wrapper: py-2 (16)
// - TagPillGroup: flex-wrap gap-1 (4px horizontal & vertical gap)
// - Each tag Group has `[&_[data-result-card-tag-pill='true']]:h-6` (24px)
const TAG_SLOT_PADDING_Y_PX = 16
const TAG_SLOT_MEDIA_PADDING_BOTTOM_PX = 8
const TAG_PILL_GAP_PX = 4
const PENDING_TAG_SKELETON_WIDTH_PX = 64
// Small button padding (18px), border (2px), icon (12px), and card pill gap (2px).
const TAG_PILL_HORIZONTAL_CHROME_PX = 34

const FALLBACK_GRID_HEIGHT_PX = 260

const trimNonEmpty = (value: unknown): string | undefined => {
    if (typeof value !== 'string') {
        return undefined
    }
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}

const isTimestampSnippet = (
    snippet: SearchSnippet,
): snippet is { text: string; offset: number } => typeof snippet !== 'string'

const mergeDisplaySnippets = (params: {
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
}): SearchSnippet[] => {
    const directSnippets = params.snippets ?? []
    const chunkDerivedSnippets = extractSnippetsFromChunkMatches(
        params.chunkMatches,
        MAX_VISIBLE_MATCH_SNIPPETS,
    ) as SearchSnippet[]
    if (directSnippets.length === 0) {
        return chunkDerivedSnippets
    }
    if (!chunkDerivedSnippets.some(isTimestampSnippet)) {
        return directSnippets
    }
    return directSnippets.map((snippet, index) => {
        if (isTimestampSnippet(snippet)) {
            return snippet
        }
        const exactMatch = chunkDerivedSnippets.find(
            (candidate) =>
                isTimestampSnippet(candidate) && candidate.text === snippet,
        )
        if (exactMatch != null) {
            return exactMatch
        }
        const indexedCandidate = chunkDerivedSnippets[index]
        if (
            indexedCandidate != null &&
            isTimestampSnippet(indexedCandidate) &&
            indexedCandidate.text === snippet
        ) {
            return indexedCandidate
        }
        return snippet
    })
}

const describeSnippets = (
    displaySnippets: SearchSnippet[],
): ResultCardTextBodyLayout | null => {
    const visible = displaySnippets.slice(0, MAX_VISIBLE_MATCH_SNIPPETS)
    if (visible.length === 0 || visible.some(isTimestampSnippet)) {
        return null
    }
    return {
        kind: 'blocks',
        blocks: visible.map((snippet, index) => ({
            text: snippet as string,
            preserveLineBreaks: true,
            horizontalPaddingPx: SNIPPET_HORIZONTAL_PADDING_PX,
            verticalSpacePx:
                SNIPPET_VERTICAL_PADDING_PX +
                (index < visible.length - 1 ? SNIPPET_GAP_PX : 0),
        })),
        horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    }
}

const getTweetDisplayText = (entity: TweetContentEntity): string =>
    decodeHTML(entity.text)
        ?.replace(/https:\/\/t\.co\/\w+/g, '')
        .trim() ?? ''

const estimateTweetTextLineCount = (text: string): number =>
    text
        .split(/\n+/)
        .reduce(
            (lineCount, line) =>
                lineCount + Math.max(1, Math.ceil(line.trim().length / 56)),
            0,
        )

const hasMediaPreviewEntries = (
    entries: Array<SocialPostMediaEntry | TweetMediaEntry>,
): boolean =>
    entries.some((entry) => {
        if (entry.type === 'youtube') {
            return false
        }
        if (entry.type === 'video') {
            return (
                trimNonEmpty(entry.thumbnail?.original_url) != null ||
                trimNonEmpty(entry.thumbnail?.asset_id) != null
            )
        }
        return (
            trimNonEmpty(entry.original_url) != null ||
            trimNonEmpty(entry.asset_id) != null
        )
    })

const hasLatexFormula = (text: string): boolean =>
    text.length > 0 &&
    splitLatexSegments(text).some((segment) => segment.type === 'latex')

const getAspectHeightPx = (
    mediaWidthPx: number,
    aspectRatioWidth: number,
    aspectRatioHeight: number,
): number => (mediaWidthPx * aspectRatioHeight) / aspectRatioWidth

const estimateTagSlotHeight = (params: {
    entity: SearchResultEntity
    hasMedia: boolean
    cardWidthPx: number
    viewportWidthPx: number
    context: GridCardHeightModelContext
}): { exact: boolean; heightPx: number; reason?: string } => {
    const { entity, hasMedia, cardWidthPx, viewportWidthPx, context } = params
    if (context.hideMetadataFooter === true) {
        return { exact: true, heightPx: 0 }
    }
    if (
        context.isAutoTagging === true ||
        context.hasAutoTaggingFailure === true ||
        entity.relevanceScore != null ||
        entity.pendingImageUpload?.status === 'failed' ||
        entity.pendingPdfImport?.status === 'failed' ||
        entity.kindleImportSaveState != null ||
        (entity.fakeType === 'pending-search-entry' &&
            entity.pendingSearchEntryDisplay === 'entity' &&
            (entity.pendingSearchEntryLoadState ?? 'running') === 'running')
    ) {
        return {
            exact: false,
            heightPx:
                TAG_SLOT_PADDING_Y_PX +
                GRID_RESULT_CARD_TAG_PILL_HEIGHT_PX +
                (hasMedia ? TAG_SLOT_MEDIA_PADDING_BOTTOM_PX : 0),
            reason: 'status-or-relevance-pill',
        }
    }
    const cachedEntity = context.contentEntitiesById?.[entity.id]
    const cachedTagIds = cachedEntity?.tag_ids
    const entityTagIds = entity.tag_ids
    const resultTagIds =
        cachedTagIds != null && cachedTagIds.length > 0
            ? cachedTagIds
            : entityTagIds != null && entityTagIds.length > 0
              ? entityTagIds
              : (entityTagIds ?? [])
    // The browse card reserves one row. The tag slot measures any change
    // once the names arrive and updates just its virtual item.
    if (entity.hasStreamedBrowseDetails && resultTagIds.length > 0) {
        return {
            exact: true,
            heightPx:
                TAG_SLOT_PADDING_Y_PX +
                GRID_RESULT_CARD_TAG_PILL_HEIGHT_PX +
                (hasMedia ? TAG_SLOT_MEDIA_PADDING_BOTTOM_PX : 0),
        }
    }
    const isLoadingTags = context.isLoadingTags === true
    const tagEntitiesById = context.tagEntitiesById ?? {}
    const pillWidths: number[] = []
    const tagFont =
        viewportWidthPx < SM_BREAKPOINT_PX ? TAG_FONT_MOBILE : TAG_FONT_DESKTOP
    for (const tagId of resultTagIds) {
        const tag = tagEntitiesById[tagId]
        if (tag != null) {
            if (tag.hidden === true) {
                continue
            }
            const specialType = getSpecialTagTypeFromTag(tag)
            const label =
                specialType != null
                    ? SPECIAL_TAG_TYPE_TO_NAME[specialType]
                    : tag.name
            const textWidth = measureSingleLineTextWidthPx(label, tagFont)
            pillWidths.push(
                Math.ceil(textWidth + TAG_PILL_HORIZONTAL_CHROME_PX),
            )
        } else if (isLoadingTags) {
            pillWidths.push(PENDING_TAG_SKELETON_WIDTH_PX)
        }
    }
    if (pillWidths.length === 0) {
        return { exact: true, heightPx: 0 }
    }
    const availableWidth = Math.max(
        1,
        cardWidthPx - RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    )
    let rowCount = 1
    let currentRowWidth = 0
    for (const pillWidth of pillWidths) {
        const clampedPillWidth = Math.min(pillWidth, availableWidth)
        if (currentRowWidth === 0) {
            currentRowWidth = clampedPillWidth
        } else if (
            currentRowWidth + TAG_PILL_GAP_PX + clampedPillWidth <=
            availableWidth
        ) {
            currentRowWidth += TAG_PILL_GAP_PX + clampedPillWidth
        } else {
            rowCount += 1
            currentRowWidth = clampedPillWidth
        }
    }
    const pillsHeightPx =
        rowCount * GRID_RESULT_CARD_TAG_PILL_HEIGHT_PX +
        (rowCount - 1) * TAG_PILL_GAP_PX
    const totalHeightPx =
        TAG_SLOT_PADDING_Y_PX +
        pillsHeightPx +
        (hasMedia ? TAG_SLOT_MEDIA_PADDING_BOTTOM_PX : 0)
    return { exact: true, heightPx: totalHeightPx }
}

const getDisplayHost = (url: string | undefined): string | undefined => {
    const trimmed = trimNonEmpty(url)
    if (!trimmed) {
        return undefined
    }
    const withProtocol = /^(?:[a-z][a-z\d+\-.]*:)?\/\//i.test(trimmed)
        ? trimmed
        : `https://${trimmed}`
    try {
        return new URL(withProtocol).hostname.replace(/^www\./, '')
    } catch {
        return undefined
    }
}

const resolveTextBodyHeight = (params: {
    textBody: ResultCardTextBodyLayout | null
    cardWidthPx: number
    collapsedLineCount?: number
}): {
    exact: boolean
    heightPx: number
    isOverflowing?: boolean
    reason?: string
} => {
    if (params.textBody == null) {
        return {
            exact: false,
            heightPx:
                (params.collapsedLineCount ?? SHRUNK_TEXT_LINES_WITHOUT_MEDIA) *
                RESULT_CARD_BODY_LINE_HEIGHT_PX,
            reason: 'unmodelled-text-body',
        }
    }
    const measurement = measureTextBodyLayout({
        textBody: params.textBody,
        cardWidthPx: params.cardWidthPx,
        collapsedLineCount: params.collapsedLineCount,
    })
    if (measurement == null) {
        return {
            exact: false,
            heightPx:
                (params.collapsedLineCount ?? SHRUNK_TEXT_LINES_WITHOUT_MEDIA) *
                RESULT_CARD_BODY_LINE_HEIGHT_PX,
            reason: 'invalid-card-width',
        }
    }
    if (measurement.isOverflowing && measurement.hasBlockVerticalSpacing) {
        return {
            exact: false,
            heightPx: measurement.renderedHeightPx,
            isOverflowing: true,
            reason: 'clamped-snippet-boxes',
        }
    }
    return {
        exact: true,
        heightPx: measurement.renderedHeightPx,
        isOverflowing: measurement.isOverflowing,
    }
}

const hasGridDatePill = (entity: SearchResultEntity): boolean => {
    if (entity.unsaved === true) {
        return false
    }
    const { dateValue } = resolveSearchResultDateValue(
        entity as SearchResultEntity & { published_at?: unknown },
    )
    return formatSearchResultDate(dateValue).length > 0
}

const describePlainTextBody = (params: {
    text: string | undefined
    displaySnippets: SearchSnippet[]
    preserveLineBreaks: boolean
    linkOptions?: PlainTextLinkOptions
}): ResultCardTextBodyLayout | null => {
    if (params.displaySnippets.length > 0) {
        return describeSnippets(params.displaySnippets)
    }
    if (!params.text) {
        return { kind: 'never-clamped' }
    }
    const shownText = params.preserveLineBreaks
        ? getPlainTextShownText(
              getPlainTextSegments(params.text, params.linkOptions ?? {}),
          )
        : params.text
    return {
        kind: 'blocks',
        blocks: [
            {
                text: shownText,
                preserveLineBreaks: params.preserveLineBreaks,
            },
        ],
        horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    }
}

/**
 * Computes a grid result card's pixel height from its data and column width.
 * Uses `@chenglou/pretext` for text bodies (and tag pill wrapping), exact CSS
 * aspect ratios for media boxes, and fixed chrome heights for headers/frames.
 */
export const computeGridResultCardHeight = (
    entity: SearchResultEntity,
    context: GridCardHeightModelContext,
): GridCardHeightResult => {
    const { cardWidthPx } = context
    if (!Number.isFinite(cardWidthPx) || cardWidthPx <= 0) {
        return {
            kind: 'estimate',
            heightPx: FALLBACK_GRID_HEIGHT_PX,
            reason: 'invalid-card-width',
        }
    }
    const viewportWidthPx =
        context.viewportWidthPx ??
        (typeof window !== 'undefined' ? window.innerWidth : 1024)
    const isSmallViewport = viewportWidthPx < SM_BREAKPOINT_PX
    const mediaWidthPx = Math.max(0, cardWidthPx - MEDIA_HORIZONTAL_INSET_PX)

    // Custom overrides, force-expanded cards, or pending fake cards fall back to DOM measurement.
    if (
        context.hasCardOverrides === true ||
        context.isForceExpanded === true ||
        context.isSavingEntity === true ||
        entity.isFake === true
    ) {
        return {
            kind: 'estimate',
            heightPx: FALLBACK_GRID_HEIGHT_PX,
            reason:
                entity.isFake === true
                    ? 'pending-fake-entity'
                    : context.isSavingEntity === true
                      ? 'streaming-url-import'
                      : 'card-override-or-expanded',
        }
    }

    const hasActiveQuery = (context.query?.trim().length ?? 0) > 0
    const shouldShowChunkPreviews =
        (context.previewMode ?? 'chunks') === 'chunks' && hasActiveQuery
    const displaySnippets = shouldShowChunkPreviews
        ? mergeDisplaySnippets({
              snippets: context.snippets,
              chunkMatches: entity.searchChunkMatches,
          })
        : []

    const finalize = (params: {
        hasMedia: boolean
        hasChildren: boolean
        childrenHeightPx: number
        mediaHeightPx: number
        exact: boolean
        isCompact?: boolean
        reason?: string
    }): GridCardHeightResult => {
        const frameChromePx = !params.hasMedia
            ? FRAME_CHROME_NO_MEDIA_PX
            : params.hasChildren
              ? FRAME_CHROME_WITH_MEDIA_AND_TEXT_PX
              : FRAME_CHROME_MEDIA_ONLY_PX
        const tagsResult = estimateTagSlotHeight({
            entity,
            hasMedia: params.hasMedia,
            cardWidthPx,
            viewportWidthPx,
            context,
        })
        const hasInlineDatePill =
            !params.hasMedia &&
            context.hideMetadataFooter !== true &&
            hasGridDatePill(entity)
        const inlineDateFooterPx = hasInlineDatePill
            ? params.isCompact === true
                ? isSmallViewport
                    ? COMPACT_INLINE_DATE_FOOTER_MOBILE_PX
                    : COMPACT_INLINE_DATE_FOOTER_DESKTOP_PX
                : isSmallViewport
                  ? INLINE_DATE_FOOTER_MOBILE_PX
                  : INLINE_DATE_FOOTER_DESKTOP_PX
            : 0
        const totalHeightPx =
            Math.round(
                (frameChromePx +
                    params.childrenHeightPx +
                    tagsResult.heightPx +
                    params.mediaHeightPx +
                    inlineDateFooterPx) *
                    100,
            ) / 100
        if (params.exact && tagsResult.exact) {
            return { kind: 'exact', heightPx: totalHeightPx }
        }
        return {
            kind: 'estimate',
            heightPx: totalHeightPx,
            reason: params.reason ?? tagsResult.reason ?? 'unknown',
        }
    }

    switch (entity.type) {
        case 'web':
        case 'substack':
        case 'chatgpt':
        case 'claude': {
            const webEntity = entity as PageEntity | SubstackPostEntity
            const hasMedia = trimNonEmpty(webEntity.image_url) != null
            const mediaHeightPx = hasMedia
                ? getAspectHeightPx(mediaWidthPx, 16, 9)
                : 0
            const hasFavicon =
                trimNonEmpty(webEntity.favicon_url) != null ||
                trimNonEmpty(webEntity.url) != null
            const hasMetadataParts =
                getDisplayHost(webEntity.url) != null ||
                trimNonEmpty(webEntity.author) != null ||
                (typeof webEntity.published_at === 'number' &&
                    Number.isFinite(webEntity.published_at))
            const hasText = Boolean(
                webEntity.description || displaySnippets.length,
            )
            const metadataLineHeightPx =
                hasFavicon || hasMetadataParts
                    ? (hasFavicon
                          ? WEB_METADATA_FAVICON_HEIGHT_PX
                          : WEB_METADATA_TEXT_HEIGHT_PX) +
                      (hasText ? WEB_METADATA_LINE_MARGIN_BOTTOM_PX : 0)
                    : 0
            const headerHeightPx =
                TITLE_ROW_TEXT_HEIGHT_PX +
                TITLE_ROW_MARGIN_BOTTOM_PX +
                metadataLineHeightPx +
                (hasText ? WEB_TEXT_SECTION_PT_PX : 0)
            const collapsedLines = hasMedia
                ? 2
                : SHRUNK_TEXT_LINES_WITHOUT_MEDIA
            const textBody = describePlainTextBody({
                text: webEntity.description,
                displaySnippets,
                preserveLineBreaks: false,
            })
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: collapsedLines,
            })
            return finalize({
                hasMedia,
                hasChildren: true,
                childrenHeightPx: headerHeightPx + textResult.heightPx,
                mediaHeightPx,
                exact: textResult.exact,
                isCompact: textResult.isOverflowing,
                reason: textResult.reason,
            })
        }

        case 'pdf': {
            const pdfEntity = entity as PdfContentEntity
            const pdfStatus = (
                pdfEntity as SearchResultEntity & { status?: string }
            ).status
            const isUploading = entity.pendingPdfImport?.status === 'uploading'
            const isMetadataLoading =
                isUploading ||
                pdfStatus === 'indexing-started' ||
                pdfStatus === 'pending' ||
                pdfStatus === 'queued' ||
                pdfStatus === 'running'
            const hasMedia = !isUploading
            const mediaHeightPx = hasMedia
                ? getAspectHeightPx(mediaWidthPx, 16, 9)
                : 0
            const abstract = pdfEntity.abstract?.trim() ?? ''
            const hasLatexInBody =
                hasLatexFormula(pdfEntity.title ?? '') ||
                displaySnippets.some((snippet) =>
                    hasLatexFormula(
                        typeof snippet === 'string' ? snippet : snippet.text,
                    ),
                ) ||
                (displaySnippets.length === 0 && hasLatexFormula(abstract))
            const authors = Array.isArray(pdfEntity.authors)
                ? pdfEntity.authors
                      .map((author) => author.trim())
                      .filter((author) => author.length > 0)
                      .join(', ')
                : ''
            const hasPublishedYear =
                typeof pdfEntity.published_at === 'number' &&
                Number.isFinite(pdfEntity.published_at)
            const hasMetadataSubtitle =
                displaySnippets.length === 0 &&
                (authors.length > 0 || hasPublishedYear)
            const yearBadgeHeightPx = isSmallViewport ? 22 : 18
            const metadataSubtitleHeightPx = hasMetadataSubtitle
                ? (hasPublishedYear
                      ? yearBadgeHeightPx
                      : WEB_METADATA_TEXT_HEIGHT_PX) +
                  WEB_METADATA_LINE_MARGIN_BOTTOM_PX
                : 0
            const hasPreviewContent =
                displaySnippets.length > 0 ||
                abstract.length > 0 ||
                isMetadataLoading
            const gapPx =
                hasMetadataSubtitle && hasPreviewContent
                    ? PDF_CONTENT_GAP_PX
                    : 0
            const titleRowHeightPx =
                PDF_TITLE_ICON_HEIGHT_PX + TITLE_ROW_MARGIN_BOTTOM_PX
            const collapsedLines = hasMedia
                ? 2
                : SHRUNK_TEXT_LINES_WITHOUT_MEDIA
            if (
                hasLatexInBody ||
                (displaySnippets.length === 0 &&
                    abstract.length === 0 &&
                    isMetadataLoading)
            ) {
                return finalize({
                    hasMedia,
                    hasChildren: true,
                    childrenHeightPx:
                        titleRowHeightPx +
                        metadataSubtitleHeightPx +
                        gapPx +
                        collapsedLines * RESULT_CARD_BODY_LINE_HEIGHT_PX,
                    mediaHeightPx,
                    exact: false,
                    reason: hasLatexInBody ? 'pdf-latex' : 'pdf-loading',
                })
            }
            const textBody = describePlainTextBody({
                text: abstract || undefined,
                displaySnippets,
                preserveLineBreaks: false,
            })
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: collapsedLines,
            })
            return finalize({
                hasMedia,
                hasChildren: true,
                childrenHeightPx:
                    titleRowHeightPx +
                    metadataSubtitleHeightPx +
                    gapPx +
                    textResult.heightPx,
                mediaHeightPx,
                exact: textResult.exact,
                reason: textResult.reason,
            })
        }

        case 'youtube':
        case 'youtubeShorts': {
            const videoEntity = entity as YoutubeContentEntity
            const summary =
                getYoutubePreferredSummary(videoEntity)?.value.trim()
            const description = summary || videoEntity.description
            const mediaHeightPx = getAspectHeightPx(mediaWidthPx, 16, 9)
            const textBody =
                displaySnippets.length > 0
                    ? describeSnippets(displaySnippets)
                    : description
                      ? {
                            kind: 'blocks' as const,
                            blocks: [
                                {
                                    text: description,
                                    preserveLineBreaks: true,
                                },
                            ],
                            horizontalInsetPx:
                                RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
                        }
                      : ({ kind: 'never-clamped' } as const)
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: SHRUNK_TEXT_LINES_WITH_MEDIA,
            })
            return finalize({
                hasMedia: true,
                hasChildren: true,
                childrenHeightPx:
                    SOCIAL_AUTHOR_HEADER_WITH_META_PX + textResult.heightPx,
                mediaHeightPx,
                exact: textResult.exact,
                reason: textResult.reason,
            })
        }

        case 'rumble': {
            const rumbleEntity = entity as RumbleContentEntity
            const primaryVideo = rumbleEntity.media?.find(
                (entry): entry is VideoMediaEntry => entry.type === 'video',
            )
            const hasMedia =
                trimNonEmpty(primaryVideo?.thumbnail?.asset_id) != null ||
                trimNonEmpty(primaryVideo?.thumbnail?.original_url) != null
            const mediaHeightPx = hasMedia
                ? getAspectHeightPx(mediaWidthPx, 16, 9)
                : 0
            const hasMeta = trimNonEmpty(rumbleEntity.author_name) != null
            const headerHeightPx = hasMeta
                ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
                : SOCIAL_AUTHOR_HEADER_NO_META_PX
            const collapsedLines = hasMedia
                ? SHRUNK_TEXT_LINES_WITH_MEDIA
                : SHRUNK_TEXT_LINES_WITHOUT_MEDIA
            const textBody =
                displaySnippets.length > 0
                    ? describeSnippets(displaySnippets)
                    : rumbleEntity.description
                      ? {
                            kind: 'blocks' as const,
                            blocks: [
                                {
                                    text: rumbleEntity.description,
                                    preserveLineBreaks: true,
                                },
                            ],
                            horizontalInsetPx:
                                RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
                        }
                      : ({ kind: 'never-clamped' } as const)
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: collapsedLines,
            })
            return finalize({
                hasMedia,
                hasChildren: true,
                childrenHeightPx: headerHeightPx + textResult.heightPx,
                mediaHeightPx,
                exact: textResult.exact,
                isCompact: textResult.isOverflowing,
                reason: textResult.reason,
            })
        }

        case 'tiktok': {
            const tiktokEntity = entity as TiktokContentEntity
            const videoEntry = extractPrimaryTiktokVideoEntry(tiktokEntity)
            const hasMedia =
                trimNonEmpty(videoEntry?.thumbnail?.original_url) != null ||
                trimNonEmpty(videoEntry?.thumbnail?.asset_id) != null
            const mediaHeightPx = hasMedia
                ? getAspectHeightPx(mediaWidthPx, 16, 9)
                : 0
            const hasMeta = trimNonEmpty(tiktokEntity.author?.uniqueId) != null
            const headerHeightPx = hasMeta
                ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
                : SOCIAL_AUTHOR_HEADER_NO_META_PX
            const description =
                tiktokEntity.description ||
                videoEntry?.thumbnail?.description ||
                'TikTok video'
            const collapsedLines = hasMedia
                ? SHRUNK_TEXT_LINES_WITH_MEDIA
                : SHRUNK_TEXT_LINES_WITHOUT_MEDIA
            const textBody =
                displaySnippets.length > 0
                    ? describeSnippets(displaySnippets)
                    : {
                          kind: 'blocks' as const,
                          blocks: [
                              {
                                  text: description,
                                  preserveLineBreaks: true,
                              },
                          ],
                          horizontalInsetPx:
                              RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
                      }
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: collapsedLines,
            })
            return finalize({
                hasMedia,
                hasChildren: true,
                childrenHeightPx: headerHeightPx + textResult.heightPx,
                mediaHeightPx,
                exact: textResult.exact,
                isCompact: textResult.isOverflowing,
                reason: textResult.reason,
            })
        }

        case 'image': {
            const imageEntity = entity as ImageContentEntity
            if (imageEntity.is_reference) {
                return { kind: 'exact', heightPx: 0 }
            }
            const hasMedia =
                trimNonEmpty(entity.pendingImageUpload?.previewUrl) != null ||
                trimNonEmpty(context.userId ?? context.currentUserId) != null
            return finalize({
                hasMedia,
                hasChildren: false,
                childrenHeightPx: 0,
                mediaHeightPx: hasMedia ? IMAGE_CARD_FIXED_MEDIA_HEIGHT_PX : 0,
                exact: true,
            })
        }

        case 'chatThread': {
            const threadEntity = entity as ChatThreadEntity
            const firstMessage = getChatThreadPreviewText(threadEntity)
            const mediaHeightPx = getAspectHeightPx(mediaWidthPx, 16, 9)
            const textWidthPx =
                cardWidthPx - RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX
            const messageMeasured = firstMessage
                ? measureCustomTextBlockHeightPx({
                      text: firstMessage,
                      widthPx: textWidthPx,
                      font: BODY_FONT,
                      lineHeightPx: RESULT_CARD_BODY_LINE_HEIGHT_PX,
                      preserveLineBreaks: false,
                  })
                : { heightPx: 0 }
            return finalize({
                hasMedia: true,
                hasChildren: true,
                childrenHeightPx:
                    TITLE_ROW_TEXT_HEIGHT_PX +
                    TITLE_ROW_MARGIN_BOTTOM_PX +
                    messageMeasured.heightPx,
                mediaHeightPx,
                exact: true,
            })
        }

        case 'twitter':
        case 'reddit':
        case 'facebook': {
            const isTwitter = entity.type === 'twitter'
            const isReddit = entity.type === 'reddit'
            const isFacebook = entity.type === 'facebook'
            const mediaEntries = isTwitter
                ? normalizeTwitterMediaEntries(
                      (entity as TweetContentEntity).media,
                  )
                : isReddit
                  ? normalizeRedditMediaEntries(entity as RedditContentEntity)
                  : Array.isArray((entity as FacebookContentEntity).media)
                    ? (entity as FacebookContentEntity).media!
                    : []
            const hasDirectMedia = hasMediaPreviewEntries(mediaEntries)
            const quotedTweetId = isTwitter
                ? trimNonEmpty((entity as TweetContentEntity).quote_tweet)
                : undefined
            const hasQuotedTweet = quotedTweetId != null
            const resolvedQuotedTweet =
                hasQuotedTweet &&
                context.contentEntitiesById?.[quotedTweetId]?.type === 'twitter'
                    ? context.contentEntitiesById[quotedTweetId]
                    : undefined
            const directMediaHeightPx = hasDirectMedia
                ? getAspectHeightPx(mediaWidthPx, 16, 9)
                : 0
            const quotedTweetHeightPx = hasQuotedTweet
                ? resolvedQuotedTweet != null
                    ? Math.round(getAspectHeightPx(mediaWidthPx, 16, 9))
                    : Math.max(
                          QUOTED_TWEET_LOADING_MIN_HEIGHT_PX,
                          getAspectHeightPx(mediaWidthPx, 16, 9),
                      )
                : 0
            const hasMedia = hasDirectMedia || hasQuotedTweet
            const mediaHeightPx =
                directMediaHeightPx +
                quotedTweetHeightPx +
                (hasDirectMedia && hasQuotedTweet
                    ? SOCIAL_MEDIA_AND_QUOTE_GAP_PX
                    : 0)
            const socialEntity = entity as
                | TweetContentEntity
                | RedditContentEntity
                | FacebookContentEntity
            const hasMeta = isTwitter
                ? trimNonEmpty(socialEntity.author_handle) != null ||
                  (typeof (socialEntity as TweetContentEntity).published_at ===
                      'number' &&
                      Number.isFinite(
                          (socialEntity as TweetContentEntity).published_at,
                      ))
                : isReddit
                  ? trimNonEmpty(
                        (socialEntity as RedditContentEntity).subreddit_name,
                    ) != null ||
                    trimNonEmpty(socialEntity.author_handle) != null
                  : trimNonEmpty(socialEntity.author_handle) != null
            const headerHeightPx = hasMeta
                ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
                : SOCIAL_AUTHOR_HEADER_NO_META_PX
            const redditTitle = isReddit
                ? trimNonEmpty((socialEntity as RedditContentEntity).title)
                : undefined
            const redditTitleHeightPx = redditTitle
                ? SOCIAL_TITLE_MARGIN_TOP_PX +
                  measureCustomTextBlockHeightPx({
                      text: redditTitle,
                      widthPx:
                          cardWidthPx -
                          RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
                      font: BODY_FONT,
                      lineHeightPx: RESULT_CARD_BODY_LINE_HEIGHT_PX,
                      preserveLineBreaks: false,
                  }).heightPx
                : 0
            const collapsedLines = hasMedia
                ? SHRUNK_TEXT_LINES_WITH_MEDIA
                : SHRUNK_TEXT_LINES_WITHOUT_MEDIA
            const cleanText = isTwitter
                ? getTweetDisplayText(socialEntity as TweetContentEntity)
                : socialEntity.text || ''
            const isClampedWhenCollapsed =
                !isTwitter ||
                estimateTweetTextLineCount(cleanText) > collapsedLines
            let textBody: ResultCardTextBodyLayout | null
            if (displaySnippets.length > 0) {
                textBody = describeSnippets(displaySnippets)
            } else if (!cleanText) {
                textBody = { kind: 'never-clamped' }
            } else if (isFacebook) {
                textBody = describePlainTextBody({
                    text: cleanText,
                    displaySnippets: [],
                    preserveLineBreaks: true,
                })
            } else {
                textBody = describeMarkdownBody({
                    text: cleanText,
                    preserveLineBreaks: isTwitter,
                    flattenParagraphs: isClampedWhenCollapsed,
                })
            }
            const effectiveCollapsedLines = isClampedWhenCollapsed
                ? collapsedLines
                : undefined
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: effectiveCollapsedLines,
            })
            return finalize({
                hasMedia,
                hasChildren: true,
                childrenHeightPx:
                    headerHeightPx + redditTitleHeightPx + textResult.heightPx,
                mediaHeightPx,
                exact: textResult.exact,
                isCompact: textResult.isOverflowing,
                reason: textResult.reason,
            })
        }

        case 'instagram': {
            const igEntity = entity as InstagramContentEntity
            const hasCarousel = hasMediaPreviewEntries(
                normalizeInstagramMediaEntries(igEntity),
            )
            const hasMeta = trimNonEmpty(igEntity.author_handle) != null
            const headerHeightPx = hasMeta
                ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
                : SOCIAL_AUTHOR_HEADER_NO_META_PX
            if (hasCarousel) {
                return finalize({
                    hasMedia: true,
                    hasChildren: true,
                    childrenHeightPx: headerHeightPx,
                    mediaHeightPx: getAspectHeightPx(mediaWidthPx, 16, 9),
                    exact: true,
                })
            }
            const textBody = describePlainTextBody({
                text: trimNonEmpty(igEntity.caption),
                displaySnippets,
                preserveLineBreaks: true,
            })
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
            })
            return finalize({
                hasMedia: false,
                hasChildren: true,
                childrenHeightPx: headerHeightPx + textResult.heightPx,
                mediaHeightPx: 0,
                exact: textResult.exact,
                isCompact: textResult.isOverflowing,
                reason: textResult.reason,
            })
        }

        case 'linkedin': {
            const liEntity = entity as LinkedInContentEntity
            const hasQuotePost = trimNonEmpty(liEntity.quote_post) != null
            if (hasQuotePost) {
                return finalize({
                    hasMedia: true,
                    hasChildren: true,
                    childrenHeightPx:
                        SOCIAL_AUTHOR_HEADER_WITH_META_PX +
                        SHRUNK_TEXT_LINES_WITH_MEDIA *
                            RESULT_CARD_BODY_LINE_HEIGHT_PX,
                    mediaHeightPx: getAspectHeightPx(mediaWidthPx, 16, 9),
                    exact: false,
                    reason: 'linkedin-quoted-post',
                })
            }
            const hasMediaEntries = hasMediaPreviewEntries(
                Array.isArray(liEntity.media) ? liEntity.media : [],
            )
            const hasFallbackDownloadImage =
                !hasMediaEntries &&
                trimNonEmpty(context.userId ?? context.currentUserId) != null
            const hasMedia = hasMediaEntries || hasFallbackDownloadImage
            const mediaHeightPx = hasMediaEntries
                ? getAspectHeightPx(mediaWidthPx, 16, 9)
                : hasFallbackDownloadImage
                  ? IMAGE_CARD_FIXED_MEDIA_HEIGHT_PX
                  : 0
            const hasMeta =
                trimNonEmpty(liEntity.author_handle) != null ||
                (typeof liEntity.published_at === 'number' &&
                    Number.isFinite(liEntity.published_at))
            const headerHeightPx = hasMeta
                ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
                : SOCIAL_AUTHOR_HEADER_NO_META_PX
            const collapsedLines = hasMedia
                ? SHRUNK_TEXT_LINES_WITH_MEDIA
                : SHRUNK_TEXT_LINES_WITHOUT_MEDIA
            const textBody = describePlainTextBody({
                text: liEntity.text,
                displaySnippets,
                preserveLineBreaks: true,
            })
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: collapsedLines,
            })
            return finalize({
                hasMedia,
                hasChildren: true,
                childrenHeightPx: headerHeightPx + textResult.heightPx,
                mediaHeightPx,
                exact: textResult.exact,
                isCompact: textResult.isOverflowing,
                reason: textResult.reason,
            })
        }

        case 'instagramProfile': {
            const profile = entity as InstagramProfileContentEntity
            const hasMeta = trimNonEmpty(profile.author_handle) != null
            const headerHeightPx = hasMeta
                ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
                : SOCIAL_AUTHOR_HEADER_NO_META_PX
            const hasFooter =
                profile.is_verified === true ||
                (Array.isArray(profile.bio_links) &&
                    profile.bio_links.length > 0)
            const textBody = describePlainTextBody({
                text: profile.description,
                displaySnippets,
                preserveLineBreaks: true,
            })
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
            })
            return finalize({
                hasMedia: false,
                hasChildren: true,
                childrenHeightPx:
                    headerHeightPx +
                    textResult.heightPx +
                    (hasFooter
                        ? INSTAGRAM_PROFILE_FOOTER_HEIGHT_PX
                        : INSTAGRAM_PROFILE_EMPTY_FOOTER_MARGIN_PX),
                mediaHeightPx: 0,
                exact: textResult.exact,
                isCompact: textResult.isOverflowing,
                reason: textResult.reason,
            })
        }

        case 'rumbleChannel': {
            const channel = entity as RumbleChannelContentEntity
            const hasMeta =
                trimNonEmpty(channel.channel_path?.split('/').pop()) != null
            const headerHeightPx = hasMeta
                ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
                : SOCIAL_AUTHOR_HEADER_NO_META_PX
            const textBody = describePlainTextBody({
                text: channel.description,
                displaySnippets,
                preserveLineBreaks: true,
            })
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
            })
            return finalize({
                hasMedia: false,
                hasChildren: true,
                childrenHeightPx: headerHeightPx + textResult.heightPx,
                mediaHeightPx: 0,
                exact: textResult.exact,
                isCompact: textResult.isOverflowing,
                reason: textResult.reason,
            })
        }

        case 'twitterProfile':
        case 'youtubeChannel':
        case 'subreddit':
        case 'linkedinProfile':
        case 'linkedinCompany': {
            let rendersBannerWrapper = false
            let hasBannerImage = false
            let hasMeta = false
            let description: string | undefined
            let linkOptions: PlainTextLinkOptions | undefined
            if (entity.type === 'twitterProfile') {
                const profile = entity as TwitterProfileContentEntity
                // TwitterProfileContent always passes a stored bannerUrl, so ProfileCardContent always renders the `mt-2` wrapper; the 3:1 image only stays mounted when a banner asset exists.
                rendersBannerWrapper = true
                hasBannerImage = Boolean(
                    Array.isArray(profile.media) &&
                    profile.media.some((entry) => entry.type === 'banner'),
                )
                hasMeta = trimNonEmpty(profile.author_handle) != null
                description = profile.description
                linkOptions = {
                    urlMappings: profile.bio_links,
                    displayLinksWithoutProtocol: true,
                    autoLinkTwitterMentions: true,
                }
            } else if (entity.type === 'youtubeChannel') {
                const channel = entity as YoutubeChannelContentEntity
                const bannerAssetId = channel.media
                    ?.find((entry) => entry.type === 'banner')
                    ?.asset_id?.trim()
                const bannerSourceUrl =
                    channel.media
                        ?.find((entry) => entry.type === 'banner')
                        ?.original_url?.trim() ||
                    getYoutubePrimaryThumbnailUrl(
                        channel as unknown as YoutubeContentEntity,
                    )
                rendersBannerWrapper = Boolean(bannerAssetId || bannerSourceUrl)
                hasBannerImage = rendersBannerWrapper
                hasMeta = trimNonEmpty(channel.channel_handle) != null
                description = channel.description
            } else if (entity.type === 'subreddit') {
                const sub = entity as SubredditContentEntity
                const bannerEntry = Array.isArray(sub.media)
                    ? sub.media.find((entry) => entry.type === 'banner')
                    : undefined
                rendersBannerWrapper =
                    trimNonEmpty(sub.subreddit_id) != null ||
                    trimNonEmpty(bannerEntry?.original_url) != null
                hasBannerImage =
                    trimNonEmpty(bannerEntry?.original_url) != null ||
                    trimNonEmpty(bannerEntry?.asset_id) != null
                hasMeta = trimNonEmpty(sub.subreddit_name) != null
                description = sub.description
            } else if (entity.type === 'linkedinProfile') {
                const profile = entity as LinkedInProfileContentEntity
                rendersBannerWrapper = Boolean(
                    profile.media?.find((entry) => entry.type === 'banner'),
                )
                hasBannerImage = rendersBannerWrapper
                hasMeta = trimNonEmpty(profile.author_handle) != null
                description = profile.description
            } else {
                const company = entity as LinkedInCompanyContentEntity
                const banner = company.media?.find(
                    (entry) => entry.type === 'banner',
                )
                rendersBannerWrapper =
                    trimNonEmpty(banner?.original_url ?? company.banner_url) !=
                    null
                hasBannerImage = rendersBannerWrapper
                hasMeta = Boolean(
                    company.canonical_url || company.url || company.external_id,
                )
                description = buildLinkedInCompanyDescription(company)
            }
            const bannerWidthPx = Math.max(
                0,
                cardWidthPx - RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
            )
            const bannerHeightPx =
                (hasBannerImage ? getAspectHeightPx(bannerWidthPx, 3, 1) : 0) +
                (rendersBannerWrapper ? PROFILE_BANNER_GAP_PX : 0)
            const headerHeightPx = hasMeta
                ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
                : SOCIAL_AUTHOR_HEADER_NO_META_PX
            const textBody = describePlainTextBody({
                text: description,
                displaySnippets,
                preserveLineBreaks: true,
                linkOptions,
            })
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
            })
            return finalize({
                hasMedia: false,
                hasChildren: true,
                childrenHeightPx:
                    bannerHeightPx + headerHeightPx + textResult.heightPx,
                mediaHeightPx: 0,
                exact: textResult.exact,
                isCompact: textResult.isOverflowing,
                reason: textResult.reason,
            })
        }

        case 'substackPublication': {
            const pub = entity as SubstackPublicationContentEntity
            const hasPublicationUrl =
                trimNonEmpty(pub.feed_url || pub.site_url) != null
            const headerHeightPx = hasPublicationUrl
                ? SUBSTACK_PUB_HEADER_WITH_URL_HEIGHT_PX
                : SUBSTACK_PUB_HEADER_NO_URL_HEIGHT_PX
            const textBody = describePlainTextBody({
                text: pub.description,
                displaySnippets,
                preserveLineBreaks: false,
            })
            const textResult = resolveTextBodyHeight({
                textBody,
                cardWidthPx,
                collapsedLineCount: SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
            })
            return finalize({
                hasMedia: false,
                hasChildren: true,
                childrenHeightPx: headerHeightPx + textResult.heightPx,
                mediaHeightPx: 0,
                exact: textResult.exact,
                isCompact: textResult.isOverflowing,
                reason: textResult.reason,
            })
        }

        case 'book':
        case 'audiobook': {
            const bookEntity = entity as
                | BookContentEntity
                | AudiobookContentEntity
            const hasCover = trimNonEmpty(bookEntity.cover_url) != null
            return finalize({
                hasMedia: false,
                hasChildren: true,
                childrenHeightPx: BOOK_MIN_HEIGHT_PX,
                mediaHeightPx: 0,
                exact: !hasCover,
                reason: hasCover ? 'book-cover-natural-ratio' : undefined,
            })
        }

        case 'annotation': {
            const annotationResult = estimatePlainTextAnnotationHeight({
                entity: entity as AnnotationEntity & SearchResultEntity,
                cardWidthPx,
                context,
            })
            return finalize({
                hasMedia: false,
                hasChildren: true,
                childrenHeightPx: annotationResult.contentHeightPx,
                mediaHeightPx: 0,
                exact: annotationResult.exact,
                isCompact: annotationResult.isFolded,
                reason: annotationResult.reason,
            })
        }

        case 'selector': {
            return finalize({
                hasMedia: false,
                hasChildren: true,
                childrenHeightPx: 140,
                mediaHeightPx: 0,
                exact: false,
                reason: 'selector-referenced-content',
            })
        }

        default:
            return {
                kind: 'estimate',
                heightPx: FALLBACK_GRID_HEIGHT_PX,
                reason: 'unknown-content-type',
            }
    }
}

/**
 * Warms the pretext text layout caches for a slice of grid items during idle
 * time so scrolling into them and mounting their cards is instant.
 */
export const warmGridCardHeights = (
    entities: ReadonlyArray<SearchResultEntity>,
    getContext: (entity: SearchResultEntity) => GridCardHeightModelContext,
): void => {
    for (const entity of entities) {
        computeGridResultCardHeight(entity, getContext(entity))
    }
}
