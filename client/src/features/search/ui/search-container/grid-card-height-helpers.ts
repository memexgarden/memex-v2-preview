import { marked, type Token, type Tokens } from 'marked'
import type {
    AnnotationEntity,
    LinkedInCompanyContentEntity,
} from '@app/common/features/page-interactions/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import {
    measureCustomTextBlockHeightPx,
    RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    type ResultCardTextBlock,
    type ResultCardTextBodyLayout,
} from '../result-cards/utils/text-body-layout'
import type { GridCardHeightModelContext } from './grid-card-height-model'
import type { SearchResultEntity } from './logic'

const BODY_FONT = '16px "Cal Sans"'
const ANNOTATION_LINE_HEIGHT_PX = 26
const ANNOTATION_FOLDED_MAX_LINES = 4
const ANNOTATION_PREVIEW_ESTIMATED_CHARS_PER_LINE = 62

export const buildLinkedInCompanyDescription = (
    entity: LinkedInCompanyContentEntity,
): string | undefined => {
    const summary = [entity.slogan, entity.description].filter(
        (value, index, values): value is string =>
            typeof value === 'string' &&
            value.trim().length > 0 &&
            values.indexOf(value) === index,
    )
    const employeeCount =
        typeof entity.employee_count === 'number' &&
        Number.isFinite(entity.employee_count)
            ? new Intl.NumberFormat().format(entity.employee_count)
            : null
    const facts = [
        ['Employees', employeeCount],
        ['Website', entity.website],
        ['Industry', entity.industry],
        ['Company size', entity.company_size],
        ['Headquarters', entity.headquarters],
        ['Type', entity.company_type],
        [
            'Founded',
            typeof entity.founded === 'number' ? String(entity.founded) : null,
        ],
    ]
        .filter((entry): entry is [string, string] => {
            const value = entry[1]
            return typeof value === 'string' && value.trim().length > 0
        })
        .map(([label, value]) => `${label}: ${value}`)
    const sections = [...summary, facts.join(' · ')].filter(Boolean)
    return sections.length > 0 ? sections.join('\n\n') : undefined
}

const extractPlainTextAnnotationParagraphs = (
    content: unknown,
): string[] | null => {
    if (content == null || typeof content !== 'object') {
        return null
    }
    const doc = content as JSONContent
    if (doc.type !== 'doc' || !Array.isArray(doc.content)) {
        return null
    }
    const paragraphs: string[] = []
    for (const block of doc.content) {
        if (block == null || typeof block !== 'object') {
            return null
        }
        if (block.type !== 'paragraph') {
            return null
        }
        const children = Array.isArray(block.content) ? block.content : []
        let line = ''
        for (const child of children) {
            if (child == null || typeof child !== 'object') {
                return null
            }
            if (child.type === 'hardBreak') {
                line += '\n'
                continue
            }
            if (child.type !== 'text' || typeof child.text !== 'string') {
                return null
            }
            if (Array.isArray(child.marks) && child.marks.length > 0) {
                return null
            }
            line += child.text
        }
        if (/^\s*>\s?/.test(line)) {
            return null
        }
        paragraphs.push(line)
    }
    return paragraphs
}

export const estimatePlainTextAnnotationHeight = (params: {
    entity: AnnotationEntity & SearchResultEntity
    cardWidthPx: number
    context: GridCardHeightModelContext
}): {
    exact: boolean
    contentHeightPx: number
    isFolded?: boolean
    reason?: string
} => {
    const { entity, cardWidthPx, context } = params
    if (
        entity.groupedParentResultId != null ||
        (context.currentUserId != null &&
            entity.user_id != null &&
            entity.user_id !== context.currentUserId)
    ) {
        return {
            exact: false,
            contentHeightPx: 140,
            reason: 'annotation-header-or-foreign',
        }
    }
    const relatedIds =
        context.referencesByContentEntityId?.[entity.id]?.contentEntityIds ?? []
    if (relatedIds.length > 0) {
        return {
            exact: false,
            contentHeightPx: 180,
            reason: 'annotation-with-references',
        }
    }
    const paragraphs = extractPlainTextAnnotationParagraphs(entity.content)
    if (paragraphs == null || paragraphs.length === 0) {
        return {
            exact: false,
            contentHeightPx: 150,
            reason: 'annotation-rich-content',
        }
    }
    const textWidthPx = cardWidthPx - RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX
    const nonEmptyParagraphs = paragraphs.filter((p) => p.trim().length > 0)
    if (nonEmptyParagraphs.length === 0) {
        return { exact: false, contentHeightPx: 40, reason: 'annotation-empty' }
    }
    const joinedForFoldCheck = nonEmptyParagraphs
        .map((p) => p.trim())
        .join('\n\n')
    const estimatedFoldLines = joinedForFoldCheck
        .split(/\r?\n/)
        .reduce(
            (sum, line) =>
                sum +
                Math.max(
                    1,
                    Math.ceil(
                        line.trim().length /
                            ANNOTATION_PREVIEW_ESTIMATED_CHARS_PER_LINE,
                    ),
                ),
            0,
        )
    const isFolded = estimatedFoldLines > ANNOTATION_FOLDED_MAX_LINES
    let totalLines = 0
    for (const paragraph of paragraphs) {
        if (paragraph.trim().length === 0) {
            totalLines += 1
            continue
        }
        const measured = measureCustomTextBlockHeightPx({
            text: paragraph,
            widthPx: textWidthPx,
            font: BODY_FONT,
            lineHeightPx: ANNOTATION_LINE_HEIGHT_PX,
            preserveLineBreaks: true,
        })
        totalLines += Math.max(1, measured.lineCount)
    }
    const visibleLines = isFolded
        ? Math.min(totalLines, ANNOTATION_FOLDED_MAX_LINES)
        : totalLines
    return {
        exact: true,
        contentHeightPx: visibleLines * ANNOTATION_LINE_HEIGHT_PX,
        isFolded,
    }
}

const MARKDOWN_LIST_INDENT_PX = 24
const MARKDOWN_TOKEN_CACHE_LIMIT = 200
const markdownTokenCache = new Map<string, Token[]>()

const getMarkdownTokens = (text: string): Token[] => {
    const cached = markdownTokenCache.get(text)
    if (cached != null) {
        return cached
    }
    const tokens = marked.lexer(text, { gfm: true })
    markdownTokenCache.set(text, tokens)
    if (markdownTokenCache.size > MARKDOWN_TOKEN_CACHE_LIMIT) {
        const oldest = markdownTokenCache.keys().next().value
        if (oldest != null) {
            markdownTokenCache.delete(oldest)
        }
    }
    return tokens
}

const getInlineMarkdownLayoutText = (
    tokens: Token[],
    preserveLineBreaks: boolean,
): string | null => {
    let text = ''
    for (const token of tokens) {
        if (token.type === 'text' || token.type === 'escape') {
            const nestedTokens = (token as Tokens.Text).tokens
            const tokenText =
                token.type === 'text' && nestedTokens?.length
                    ? getInlineMarkdownLayoutText(
                          nestedTokens,
                          preserveLineBreaks,
                      )
                    : token.text
            if (tokenText == null) {
                return null
            }
            text += tokenText
            continue
        }
        if (token.type === 'del' || token.type === 'link') {
            const innerText = getInlineMarkdownLayoutText(
                (token as Tokens.Del | Tokens.Link).tokens,
                preserveLineBreaks,
            )
            if (innerText == null) {
                return null
            }
            text += innerText
            continue
        }
        if (token.type === 'br' && preserveLineBreaks) {
            text += '\n'
            continue
        }
        return null
    }
    return text
}

export const describeMarkdownBody = (params: {
    text: string
    preserveLineBreaks: boolean
    flattenParagraphs: boolean
}): ResultCardTextBodyLayout | null => {
    const normalizedText = params.preserveLineBreaks
        ? params.text.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n')
        : params.text
    const blocks: ResultCardTextBlock[] = []
    let inlineRun = ''
    const pushBlock = (
        blockText: string,
        block: Partial<ResultCardTextBlock> = {},
    ) => {
        if (blockText.length > 0) {
            blocks.push({
                ...block,
                text: blockText,
                preserveLineBreaks: params.preserveLineBreaks,
            })
        }
    }
    for (const token of getMarkdownTokens(normalizedText)) {
        if (token.type === 'space') {
            continue
        }
        if (token.type === 'paragraph' || token.type === 'heading') {
            const inlineText = getInlineMarkdownLayoutText(
                (token as Tokens.Paragraph | Tokens.Heading).tokens,
                params.preserveLineBreaks,
            )
            if (inlineText == null) {
                return null
            }
            if (token.type === 'paragraph' && params.flattenParagraphs) {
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
                const inlineTokens = (itemToken as Tokens.Text).tokens
                const itemText = Array.isArray(inlineTokens)
                    ? getInlineMarkdownLayoutText(
                          inlineTokens,
                          params.preserveLineBreaks,
                      )
                    : getInlineMarkdownLayoutText(
                          [itemToken],
                          params.preserveLineBreaks,
                      )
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
