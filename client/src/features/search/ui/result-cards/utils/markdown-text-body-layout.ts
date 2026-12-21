import type { Token, Tokens } from 'marked'
import { getMarkdownTokens } from '../utils'
import {
    RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    type ResultCardTextBlock,
    type ResultCardTextBodyLayout,
} from './text-body-layout'
import { MARKDOWN_LIST_INDENT_PX } from './markdown-elements'

/**
 * The text that `MarkdownContent` lays out for inline tokens, or null when
 * an inline token renders as something other than body text: bold or italic
 * text (another font weight or style), code (the mono font), an image or raw
 * HTML. Links and @mentions are inline `<a>` elements in the body font, so
 * they lay out as their label. The caller renders without `urlMappings` and
 * `displayLinksWithoutProtocol`, so a link's label is its own text.
 */
const getInlineLayoutText = (
    tokens: Token[],
    params: { preserveLineBreaks: boolean },
): string | null => {
    let text = ''
    for (const token of tokens) {
        if (token.type === 'text' || token.type === 'escape') {
            const nestedTokens = (token as Tokens.Text).tokens
            const tokenText =
                token.type === 'text' && nestedTokens?.length
                    ? getInlineLayoutText(nestedTokens, params)
                    : token.text
            if (tokenText == null) {
                return null
            }
            text += tokenText
            continue
        }
        if (token.type === 'del' || token.type === 'link') {
            const innerText = getInlineLayoutText(
                (token as Tokens.Del | Tokens.Link).tokens,
                params,
            )
            if (innerText == null) {
                return null
            }
            text += innerText
            continue
        }
        // A `<br>` breaks the line; only `pre-line` text can say that.
        if (token.type === 'br' && params.preserveLineBreaks) {
            text += '\n'
            continue
        }
        return null
    }
    return text
}

/**
 * The layout of a `MarkdownContent` body in a clamped text body, images
 * shown. With `flattenParagraphs` (`flattenParagraphsForClamp`), paragraphs
 * run together in one inline flow, each followed by a space; otherwise each
 * paragraph is a block. Headings (semibold, body size) and list items
 * (inset by the list's start padding, markers outside) are blocks of their
 * own. No block has a margin, so every block uses the body line height.
 * Null when the body holds anything else; the card then measures its DOM.
 */
export const describeClampedMarkdownTextBody = ({
    text,
    preserveLineBreaks,
    flattenParagraphs,
}: {
    text: string
    preserveLineBreaks: boolean
    flattenParagraphs: boolean
}): ResultCardTextBodyLayout | null => {
    const normalizedText = preserveLineBreaks
        ? text.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n')
        : text
    const params = { preserveLineBreaks }
    const blocks: ResultCardTextBlock[] = []
    let inlineRun = ''
    const pushBlock = (
        blockText: string,
        block: Partial<ResultCardTextBlock> = {},
    ) => {
        if (blockText.length > 0) {
            blocks.push({ ...block, text: blockText, preserveLineBreaks })
        }
    }
    for (const token of getMarkdownTokens(normalizedText)) {
        if (token.type === 'space') {
            continue
        }
        if (token.type === 'paragraph' || token.type === 'heading') {
            const inlineText = getInlineLayoutText(
                (token as Tokens.Paragraph | Tokens.Heading).tokens,
                params,
            )
            if (inlineText == null) {
                return null
            }
            if (token.type === 'paragraph' && flattenParagraphs) {
                inlineRun += inlineText.length > 0 ? `${inlineText} ` : ''
                continue
            }
            pushBlock(inlineRun)
            inlineRun = ''
            pushBlock(inlineText, { isSemibold: token.type === 'heading' })
            continue
        }
        if (token.type !== 'list') {
            return null
        }
        pushBlock(inlineRun)
        inlineRun = ''
        const listItemBlock = { horizontalPaddingPx: MARKDOWN_LIST_INDENT_PX }
        for (const item of (token as Tokens.List).items) {
            if (item.task) {
                return null
            }
            const blockCountBeforeItem = blocks.length
            let itemRun = ''
            for (const itemToken of item.tokens) {
                const isParagraph = itemToken.type === 'paragraph'
                if (!isParagraph && itemToken.type !== 'text') {
                    return null
                }
                // A list item's text renders its inline tokens, or its text
                // when it has none.
                const inlineTokens = (itemToken as Tokens.Text).tokens
                const itemText = Array.isArray(inlineTokens)
                    ? getInlineLayoutText(inlineTokens, params)
                    : getInlineLayoutText([itemToken], params)
                if (itemText == null) {
                    return null
                }
                if (isParagraph) {
                    pushBlock(itemRun, listItemBlock)
                    itemRun = ''
                    pushBlock(itemText, listItemBlock)
                    continue
                }
                itemRun += itemText
            }
            pushBlock(itemRun, listItemBlock)
            // An empty item still shows its marker on a line of its own.
            if (blocks.length === blockCountBeforeItem) {
                return null
            }
        }
    }
    pushBlock(inlineRun)
    return {
        kind: 'blocks',
        blocks,
        horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    }
}

/**
 * The layout of a `MarkdownContent` body in a list row, whose rules show it
 * in one clamped line with `white-space: normal`, `overflow-wrap: normal` and
 * `<br>` hidden. Paragraphs flattened for the clamp run together in one
 * inline flow; unflattened paragraphs are inline `nowrap` runs that cannot
 * wrap, so they never take a second line. Null when the body holds anything
 * but paragraphs of body text; the card then measures its DOM.
 */
export const describeListRowMarkdownTextBody = ({
    text,
    preserveLineBreaks,
    flattenParagraphs,
}: {
    text: string
    preserveLineBreaks: boolean
    flattenParagraphs: boolean
}): ResultCardTextBodyLayout | null => {
    const normalizedText = preserveLineBreaks
        ? text.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n')
        : text
    const paragraphTexts: string[] = []
    for (const token of getMarkdownTokens(normalizedText)) {
        if (token.type === 'space') {
            continue
        }
        if (token.type !== 'paragraph') {
            return null
        }
        // A hidden `<br>` adds no space; `getInlineLayoutText` returns null
        // for it without `preserveLineBreaks`.
        const paragraphText = getInlineLayoutText(
            (token as Tokens.Paragraph).tokens,
            { preserveLineBreaks: false },
        )
        if (paragraphText == null) {
            return null
        }
        paragraphTexts.push(paragraphText)
    }
    if (!flattenParagraphs || paragraphTexts.length === 0) {
        return { kind: 'never-clamped' }
    }
    return {
        kind: 'blocks',
        blocks: [
            {
                text: paragraphTexts.join(' '),
                preserveLineBreaks: false,
                hasNormalOverflowWrap: true,
            },
        ],
        horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
        collapsedLineCount: 1,
    }
}
