import {
    ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
    RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
} from './constants'

const LINE_TOP_TOLERANCE_PX = 1
const OVERFLOW_TOLERANCE_PX = 1
export const RESULT_CARD_FIRST_MATCH_PREVIEW_MAX_HEIGHT_PX = 200

type TextLineRect = Pick<DOMRect, 'top' | 'bottom' | 'width' | 'height'>

export const collectUniqueRenderedTextLines = (
    rects: TextLineRect[],
): Array<{ top: number; bottom: number }> => {
    const lines: Array<{ top: number; bottom: number }> = []

    for (const rect of rects) {
        if (rect.width <= 0 || rect.height <= 0) {
            continue
        }

        const existingLine = lines.find(
            (line) => Math.abs(line.top - rect.top) <= LINE_TOP_TOLERANCE_PX,
        )

        if (existingLine) {
            existingLine.top = Math.min(existingLine.top, rect.top)
            existingLine.bottom = Math.max(existingLine.bottom, rect.bottom)
            continue
        }

        lines.push({ top: rect.top, bottom: rect.bottom })
    }

    return lines.sort((lineA, lineB) => lineA.top - lineB.top)
}

const getElementContentHeight = (element: HTMLElement): number => {
    const measuredHeight = Math.max(
        element.scrollHeight,
        element.offsetHeight,
        element.getBoundingClientRect().height,
    )

    return Number.isFinite(measuredHeight) ? measuredHeight : 0
}

const getRelativeElementOffsetTop = ({
    containerElement,
    nestedElement,
}: {
    containerElement: HTMLElement
    nestedElement: HTMLElement
}): number =>
    nestedElement.getBoundingClientRect().top -
    containerElement.getBoundingClientRect().top

const getCollapsedContentHeightForOverflow = (
    contentHeight: number,
    collapsedContentHeight = RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
): number | null =>
    contentHeight - collapsedContentHeight > OVERFLOW_TOLERANCE_PX
        ? collapsedContentHeight
        : null

export const getResultCardTextClampHeight = ({
    textElement,
}: {
    textElement?: HTMLElement | null
    hasMedia: boolean
}): number | null => {
    if (!textElement) {
        return null
    }

    return getCollapsedContentHeightForOverflow(
        getElementContentHeight(textElement),
    )
}

export const shouldShrinkResultCard = ({
    textElement,
    hasMedia,
}: {
    textElement?: HTMLElement | null
    hasMedia: boolean
}): boolean => getResultCardTextClampHeight({ textElement, hasMedia }) != null

export const getAnnotationResultCardTextClampHeight = ({
    textElement,
    editorContentElement,
}: {
    textElement?: HTMLElement | null
    editorContentElement?: HTMLElement | null
}): number | null => {
    if (!textElement || !editorContentElement) {
        return null
    }

    const editorOffsetTop = getRelativeElementOffsetTop({
        containerElement: textElement,
        nestedElement: editorContentElement,
    })
    const contentHeight = Math.max(
        getElementContentHeight(textElement),
        editorOffsetTop + getElementContentHeight(editorContentElement),
    )

    return getCollapsedContentHeightForOverflow(
        contentHeight,
        ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
    )
}

export const shouldShrinkAnnotationResultCard = ({
    textElement,
    editorContentElement,
}: {
    textElement?: HTMLElement | null
    editorContentElement?: HTMLElement | null
}): boolean =>
    getAnnotationResultCardTextClampHeight({
        textElement,
        editorContentElement,
    }) != null
