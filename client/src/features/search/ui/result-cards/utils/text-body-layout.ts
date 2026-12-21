import {
    layout,
    measureNaturalWidth,
    prepare,
    prepareWithSegments,
    type PreparedText,
} from '@chenglou/pretext'

/**
 * One block of a card's shrinkable text body: the text that one block box
 * shows, laid out in the body font. Each block starts on a new line.
 */
export type ResultCardTextBlock = {
    text: string
    /** `white-space: pre-line`: newlines break lines. Otherwise `normal`. */
    preserveLineBreaks: boolean
    /** Horizontal padding of the block, both sides together. */
    horizontalPaddingPx?: number
    /** Vertical padding and margin of the block, which add to its height. */
    verticalSpacePx?: number
    /** `font-semibold` (a Markdown heading); otherwise the regular weight. */
    isSemibold?: boolean
    /**
     * `overflow-wrap: normal` (a list row): a word longer than the line does
     * not break, so a text without a break opportunity stays on one line.
     */
    hasNormalOverflowWrap?: boolean
}

/**
 * What the shrinkable text body of a card shows, so the shrink state can be
 * calculated from the data and the card width before the first render.
 * `never-clamped`: the body has no line clamp, so it never overflows; for a
 * card without a shrink mode, the card renders no text section at all.
 * `blocks`: the clamped body holds these blocks, in the body font
 * (16 px Cal Sans, 24 px lines), inset from the card's edges.
 */
export type ResultCardTextBodyLayout =
    | { kind: 'never-clamped' }
    | {
          kind: 'blocks'
          blocks: ResultCardTextBlock[]
          /** Card border and padding left and right of the body together. */
          horizontalInsetPx: number
          /** The lines that the collapsed body shows, when not the card's. */
          collapsedLineCount?: number
      }

/** Border (1 px) and padding (12 px) of the card on each side; equal with media. */
export const RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX = 26
// A list row's content: `pr-28` for the actions, and the media slot
// (`w-40` with `m-1` on each side) and the row's `gap-3` when it has media.
const LIST_ROW_ACTIONS_INSET_PX = 112
const LIST_ROW_MEDIA_SLOT_INSET_PX = 180

/** The width that a list row takes from its text column, beyond the card's inset. */
export const getListRowTextInsetPx = (hasRowMediaSlot: boolean): number =>
    LIST_ROW_ACTIONS_INSET_PX +
    (hasRowMediaSlot ? LIST_ROW_MEDIA_SLOT_INSET_PX : 0)
export const RESULT_CARD_BODY_LINE_HEIGHT_PX = 24
const BODY_FONT = '16px "Cal Sans"'
const SEMIBOLD_BODY_FONT = '600 16px "Cal Sans"'
const BODY_LINE_HEIGHT_PX = RESULT_CARD_BODY_LINE_HEIGHT_PX
const BODY_FONT_SIZE_PX = 16
// The clamped body's `max-height: calc(lines * 1.7em + 0.35em)`.
const CLAMP_MAX_HEIGHT_EM_PER_LINE = 1.7
const CLAMP_MAX_HEIGHT_EXTRA_EM = 0.35
// The DOM measurement counted an overflow above this many pixels.
const OVERFLOW_TOLERANCE_PX = 2
const PREPARED_CACHE_LIMIT = 400
const LINE_COUNT_CACHE_LIMIT = 2000
const NATURAL_WIDTH_CACHE_LIMIT = 500

const preparedTextCache = new Map<string, PreparedText>()
const lineCountCache = new Map<string, number>()
const naturalWidthCache = new Map<string, number>()

const trimCache = <T>(cache: Map<string, T>, limit: number) => {
    if (cache.size <= limit) {
        return
    }
    const oldestKey = cache.keys().next().value
    if (oldestKey != null) {
        cache.delete(oldestKey)
    }
}

/** `pre-line` collapses spaces and drops them around newlines; pretext's `pre-wrap` then keeps the newlines. */
const normalizeBlockText = (block: ResultCardTextBlock): string =>
    block.preserveLineBreaks
        ? block.text.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n')
        : block.text

// White space, or a script that breaks between its characters (CJK).
const BREAK_OPPORTUNITY_PATTERN =
    /[\s\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/

const hasBreakOpportunity = (text: string): boolean =>
    BREAK_OPPORTUNITY_PATTERN.test(text.trim())

const getBlockLineCount = (
    block: ResultCardTextBlock,
    widthPx: number,
): number => {
    const text = normalizeBlockText(block)
    if (text.trim().length === 0) {
        return 0
    }
    const whiteSpace = block.preserveLineBreaks ? 'pre-wrap' : 'normal'
    const font = block.isSemibold ? SEMIBOLD_BODY_FONT : BODY_FONT
    const textKey = `${font}\u0000${whiteSpace}\u0000${text}`
    const lineCountKey = `${widthPx}\u0000${block.hasNormalOverflowWrap === true}\u0000${textKey}`
    const cachedLineCount = lineCountCache.get(lineCountKey)
    if (cachedLineCount != null) {
        return cachedLineCount
    }
    let prepared = preparedTextCache.get(textKey)
    if (prepared == null) {
        prepared = prepare(text, font, { whiteSpace })
        preparedTextCache.set(textKey, prepared)
        trimCache(preparedTextCache, PREPARED_CACHE_LIMIT)
    }
    const { lineCount: wrappedLineCount } = layout(
        prepared,
        widthPx,
        BODY_LINE_HEIGHT_PX,
    )
    const lineCount =
        block.hasNormalOverflowWrap === true && !hasBreakOpportunity(text)
            ? Math.min(wrappedLineCount, 1)
            : wrappedLineCount
    lineCountCache.set(lineCountKey, lineCount)
    trimCache(lineCountCache, LINE_COUNT_CACHE_LIMIT)
    return lineCount
}

export type ResultCardTextBodyHeightMeasurement = {
    lineCount: number
    naturalHeightPx: number
    /** The rendered height when collapsed to `collapsedLineCount` (or natural when not overflowing). */
    renderedHeightPx: number
    isOverflowing: boolean
    /** True when any block carries vertical padding or margin (e.g. search match snippet boxes). */
    hasBlockVerticalSpacing: boolean
}

export const measureSingleLineTextWidthPx = (
    text: string,
    font: string,
): number => {
    const trimmed = text.trim()
    if (trimmed.length === 0) {
        return 0
    }
    const cacheKey = `${font}\u0000${trimmed}`
    const cached = naturalWidthCache.get(cacheKey)
    if (cached != null) {
        return cached
    }
    const width = measureNaturalWidth(
        prepareWithSegments(trimmed, font, { whiteSpace: 'normal' }),
    )
    naturalWidthCache.set(cacheKey, width)
    trimCache(naturalWidthCache, NATURAL_WIDTH_CACHE_LIMIT)
    return width
}

export const measureCustomTextBlockHeightPx = ({
    text,
    widthPx,
    font = BODY_FONT,
    lineHeightPx = BODY_LINE_HEIGHT_PX,
    preserveLineBreaks = false,
    maxLines,
}: {
    text: string
    widthPx: number
    font?: string
    lineHeightPx?: number
    preserveLineBreaks?: boolean
    maxLines?: number
}): { lineCount: number; heightPx: number; isOverflowing: boolean } => {
    const normalized = preserveLineBreaks
        ? text.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n')
        : text
    if (
        normalized.trim().length === 0 ||
        !Number.isFinite(widthPx) ||
        widthPx <= 0
    ) {
        return { lineCount: 0, heightPx: 0, isOverflowing: false }
    }
    const whiteSpace = preserveLineBreaks ? 'pre-wrap' : 'normal'
    const textKey = `${font}\u0000${whiteSpace}\u0000${normalized}`
    const lineCountKey = `${widthPx}\u0000false\u0000${textKey}`
    let lineCount = lineCountCache.get(lineCountKey)
    if (lineCount == null) {
        let prepared = preparedTextCache.get(textKey)
        if (prepared == null) {
            prepared = prepare(normalized, font, { whiteSpace })
            preparedTextCache.set(textKey, prepared)
            trimCache(preparedTextCache, PREPARED_CACHE_LIMIT)
        }
        lineCount = layout(prepared, widthPx, lineHeightPx).lineCount
        lineCountCache.set(lineCountKey, lineCount)
        trimCache(lineCountCache, LINE_COUNT_CACHE_LIMIT)
    }
    const isOverflowing =
        maxLines != null && maxLines > 0 && lineCount > maxLines
    const visibleLines = isOverflowing ? maxLines : lineCount
    return {
        lineCount,
        heightPx: visibleLines * lineHeightPx,
        isOverflowing,
    }
}

/**
 * Measures the line count, natural height, overflow state, and collapsed
 * height of a card's text body from data and card width, populating the shared
 * pretext caches that `UniversalResultCard` reuses on mount.
 */
export const measureTextBodyLayout = ({
    textBody,
    cardWidthPx,
    collapsedLineCount: cardCollapsedLineCount,
    extraInsetPx = 0,
}: {
    textBody: ResultCardTextBodyLayout
    cardWidthPx: number | undefined
    collapsedLineCount?: number
    /** Width that the card's layout takes beside the body, such as a list row's. */
    extraInsetPx?: number
}): ResultCardTextBodyHeightMeasurement | null => {
    if (textBody.kind === 'never-clamped') {
        return {
            lineCount: 0,
            naturalHeightPx: 0,
            renderedHeightPx: 0,
            isOverflowing: false,
            hasBlockVerticalSpacing: false,
        }
    }
    if (
        cardWidthPx == null ||
        !Number.isFinite(cardWidthPx) ||
        cardWidthPx <= 0
    ) {
        return null
    }
    const bodyWidthPx = cardWidthPx - textBody.horizontalInsetPx - extraInsetPx
    if (!Number.isFinite(bodyWidthPx) || bodyWidthPx <= 0) {
        return null
    }
    const collapsedLineCount =
        textBody.collapsedLineCount ?? cardCollapsedLineCount
    let lineCount = 0
    let naturalHeightPx = 0
    let hasBlockVerticalSpacing = false
    for (const block of textBody.blocks) {
        const blockWidthPx = bodyWidthPx - (block.horizontalPaddingPx ?? 0)
        if (blockWidthPx <= 0) {
            return null
        }
        const blockLineCount = getBlockLineCount(block, blockWidthPx)
        const verticalSpacePx = block.verticalSpacePx ?? 0
        if (verticalSpacePx > 0) {
            hasBlockVerticalSpacing = true
        }
        lineCount += blockLineCount
        naturalHeightPx +=
            blockLineCount * BODY_LINE_HEIGHT_PX + verticalSpacePx
    }
    if (collapsedLineCount == null || collapsedLineCount <= 0) {
        return {
            lineCount,
            naturalHeightPx,
            renderedHeightPx: naturalHeightPx,
            isOverflowing: false,
            hasBlockVerticalSpacing,
        }
    }
    const clampMaxHeightPx =
        (collapsedLineCount * CLAMP_MAX_HEIGHT_EM_PER_LINE +
            CLAMP_MAX_HEIGHT_EXTRA_EM) *
        BODY_FONT_SIZE_PX
    const isOverflowing =
        lineCount > collapsedLineCount ||
        naturalHeightPx - clampMaxHeightPx > OVERFLOW_TOLERANCE_PX
    const renderedHeightPx = !isOverflowing
        ? naturalHeightPx
        : hasBlockVerticalSpacing
          ? Math.min(naturalHeightPx, clampMaxHeightPx)
          : Math.min(lineCount, collapsedLineCount) * BODY_LINE_HEIGHT_PX
    return {
        lineCount,
        naturalHeightPx,
        renderedHeightPx,
        isOverflowing,
        hasBlockVerticalSpacing,
    }
}

/**
 * Whether the clamped text body overflows its collapsed lines, calculated
 * the way the DOM measurement found it: more lines than the clamp shows, or
 * a body taller than the clamp's maximum height. Null when the card width is
 * not known yet; the card then measures its DOM after mount.
 */
export const getPrecalculatedTextBodyShrink = ({
    textBody,
    cardWidthPx,
    collapsedLineCount: cardCollapsedLineCount,
    extraInsetPx = 0,
}: {
    textBody: ResultCardTextBodyLayout
    cardWidthPx: number | undefined
    collapsedLineCount: number
    /** Width that the card's layout takes beside the body, such as a list row's. */
    extraInsetPx?: number
}): boolean | null => {
    const measurement = measureTextBodyLayout({
        textBody,
        cardWidthPx,
        collapsedLineCount: cardCollapsedLineCount,
        extraInsetPx,
    })
    return measurement == null ? null : measurement.isOverflowing
}
