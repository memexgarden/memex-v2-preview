import {
    layout,
    prepare,
    type PreparedText,
    type PrepareOptions,
} from '@chenglou/pretext'

export type ResultCardPretextTextBody = {
    text: string
    fontFamily: 'sans' | 'serif'
    preserveLineBreaks?: boolean
    fontSizePx?: number
    lineHeightPx?: number
    horizontalPaddingPx?: number
    minTextWidthPx?: number
}

export type ResultCardPretextTextBodyShrinkInput = {
    textBody: ResultCardPretextTextBody
    cardWidthPx?: number
    collapsedLineCount?: number
}

export type ResultCardPretextTextBodyMeasurementInput =
    ResultCardPretextTextBodyShrinkInput

export type ResultCardPretextTextBodyMeasurement = {
    lineCount: number
    heightPx: number
    collapsedHeightPx: number | null
    isOverflowingCollapsedLines: boolean
}

const MIN_TEXT_WIDTH_PX = 120
const HORIZONTAL_TEXT_PADDING_PX = 32
const DEFAULT_FONT_SIZE_PX = 16
const DEFAULT_LINE_HEIGHT_PX = 27.2
const PREPARED_TEXT_CACHE_MAX_ENTRIES = 400
const FONT_FAMILY_BY_KIND: Record<
    ResultCardPretextTextBody['fontFamily'],
    string
> = {
    sans: '"Cal Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    serif: '"IBM Plex Serif", "DM Serif Display", ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
}
const preparedTextCache = new Map<string, PreparedText>()

const getTextLayoutWidthPx = ({
    cardWidthPx,
    textBody,
}: {
    cardWidthPx?: number
    textBody: ResultCardPretextTextBody
}): number | null => {
    if (cardWidthPx == null || !Number.isFinite(cardWidthPx)) {
        return null
    }

    return Math.max(
        textBody.minTextWidthPx ?? MIN_TEXT_WIDTH_PX,
        cardWidthPx -
            (textBody.horizontalPaddingPx ?? HORIZONTAL_TEXT_PADDING_PX),
    )
}

const getCanvasFont = (textBody: ResultCardPretextTextBody): string => {
    const fontSizePx = textBody.fontSizePx ?? DEFAULT_FONT_SIZE_PX

    return `${fontSizePx}px ${FONT_FAMILY_BY_KIND[textBody.fontFamily]}`
}

const getPrepareOptions = (
    textBody: ResultCardPretextTextBody,
): PrepareOptions => ({
    whiteSpace: textBody.preserveLineBreaks === true ? 'pre-wrap' : 'normal',
})

const getPreparedTextCacheKey = (
    textBody: ResultCardPretextTextBody,
): string => {
    const options = getPrepareOptions(textBody)

    return JSON.stringify({
        text: textBody.text,
        font: getCanvasFont(textBody),
        whiteSpace: options.whiteSpace,
        wordBreak: options.wordBreak,
        letterSpacing: options.letterSpacing,
    })
}

const getPreparedText = (textBody: ResultCardPretextTextBody): PreparedText => {
    const cacheKey = getPreparedTextCacheKey(textBody)
    const cached = preparedTextCache.get(cacheKey)
    if (cached != null) {
        return cached
    }

    const prepared = prepare(
        textBody.text,
        getCanvasFont(textBody),
        getPrepareOptions(textBody),
    )
    preparedTextCache.set(cacheKey, prepared)
    if (preparedTextCache.size > PREPARED_TEXT_CACHE_MAX_ENTRIES) {
        const oldestCacheKey = preparedTextCache.keys().next().value
        if (oldestCacheKey != null) {
            preparedTextCache.delete(oldestCacheKey)
        }
    }

    return prepared
}

export const measureResultCardPretextTextBody = ({
    textBody,
    cardWidthPx,
    collapsedLineCount,
}: ResultCardPretextTextBodyMeasurementInput): ResultCardPretextTextBodyMeasurement | null => {
    const normalizedText = textBody.text.trim()
    if (!normalizedText) {
        return {
            lineCount: 0,
            heightPx: 0,
            collapsedHeightPx: null,
            isOverflowingCollapsedLines: false,
        }
    }

    const layoutWidthPx = getTextLayoutWidthPx({ cardWidthPx, textBody })
    if (layoutWidthPx == null) {
        return null
    }

    const lineHeightPx = textBody.lineHeightPx ?? DEFAULT_LINE_HEIGHT_PX
    const result = layout(
        getPreparedText(textBody),
        layoutWidthPx,
        lineHeightPx,
    )
    const collapsedHeightPx =
        collapsedLineCount != null && collapsedLineCount > 0
            ? collapsedLineCount * lineHeightPx
            : null

    return {
        lineCount: result.lineCount,
        heightPx: result.height,
        collapsedHeightPx,
        isOverflowingCollapsedLines:
            collapsedLineCount != null &&
            collapsedLineCount > 0 &&
            result.lineCount > collapsedLineCount,
    }
}

export const canPretextProveTextBodyShrink = ({
    textBody,
    cardWidthPx,
    collapsedLineCount,
}: ResultCardPretextTextBodyShrinkInput): boolean => {
    if (collapsedLineCount == null || collapsedLineCount <= 0) {
        return false
    }

    const measurement = measureResultCardPretextTextBody({
        textBody,
        cardWidthPx,
        collapsedLineCount,
    })
    if (measurement == null) {
        return false
    }

    return measurement.isOverflowingCollapsedLines
}
