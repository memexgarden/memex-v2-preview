import type { JSONContent } from '@tiptap/core'
import {
    Marked,
    type Token,
    type Tokens,
    type TokenizerExtension,
} from 'marked'
import { STORED_REFERENCE_TOKEN_REGEX } from './reference-tokens'
import { getStandaloneDisplayLatex } from './latex-segments'

type TextMark = NonNullable<JSONContent['marks']>[number]
type ReferenceNodeFormat = 'runtime' | 'storage'

const INLINE_MATH_TOKEN = 'memexInlineMath'
const BLOCK_MATH_TOKEN = 'memexBlockMath'

// Same delimiters as `splitLatexSegments`; `$$` is checked before `$`.
const INLINE_MATH_DELIMITERS = [
    { open: '$$', close: '$$', displayMode: true },
    { open: '\\[', close: '\\]', displayMode: true },
    { open: '\\(', close: '\\)', displayMode: false },
    { open: '$', close: '$', displayMode: false },
] as const

// A display formula on its own lines. LaTeX math cannot contain a blank line.
const BLOCK_MATH_REGEX =
    /^ {0,3}(?:\$\$((?:(?!\$\$|\n[ \t]*\n)[\s\S])+?)\$\$|\\\[((?:(?!\\\]|\n[ \t]*\n)[\s\S])+?)\\\])[ \t]*(?:\n+|$)/

const findUnescapedDelimiter = (
    src: string,
    delimiter: string,
    fromIndex: number,
): number => {
    let searchIndex = fromIndex
    while (searchIndex < src.length) {
        const index = src.indexOf(delimiter, searchIndex)
        if (index === -1) return -1
        if (src[index - 1] !== '\\') return index
        searchIndex = index + delimiter.length
    }
    return -1
}

// Math is tokenized by the Markdown lexer so that fenced and inline code stay
// untouched and emphasis characters inside a formula are not parsed as marks.
const inlineMathExtension: TokenizerExtension = {
    name: INLINE_MATH_TOKEN,
    level: 'inline',
    start: (src) => {
        const index = src.search(/\$|\\[([]/)
        return index === -1 ? undefined : index
    },
    tokenizer: (src) => {
        const delimiter = INLINE_MATH_DELIMITERS.find((candidate) =>
            src.startsWith(candidate.open),
        )
        if (!delimiter) return undefined
        if (delimiter.open === '$' && /[\s\d]/.test(src[1] ?? ' ')) {
            return undefined
        }
        const closeIndex = findUnescapedDelimiter(
            src,
            delimiter.close,
            delimiter.open.length,
        )
        if (closeIndex === -1) return undefined
        const latex = src.slice(delimiter.open.length, closeIndex).trim()
        if (!latex) return undefined
        return {
            type: INLINE_MATH_TOKEN,
            raw: src.slice(0, closeIndex + delimiter.close.length),
            text: latex,
            displayMode: delimiter.displayMode,
        }
    },
}

const blockMathExtension: TokenizerExtension = {
    name: BLOCK_MATH_TOKEN,
    level: 'block',
    // Only a line start may end a paragraph early.
    start: (src) => {
        const match = /\n {0,3}(?:\$\$|\\\[)/.exec(src)
        return match ? match.index + 1 : undefined
    },
    tokenizer: (src) => {
        const match = BLOCK_MATH_REGEX.exec(src)
        const latex = (match?.[1] ?? match?.[2])?.trim()
        if (!match || !latex) return undefined
        return { type: BLOCK_MATH_TOKEN, raw: match[0], text: latex }
    },
}

const markdownLexer = new Marked({
    gfm: true,
    extensions: [blockMathExtension, inlineMathExtension],
})

const addMark = (
    marks: TextMark[],
    nextMark: TextMark,
): NonNullable<JSONContent['marks']> => {
    // The code mark excludes every other mark; a link keeps its href instead.
    if (nextMark.type === 'code') {
        return marks.some((mark) => mark.type === 'link') ? marks : [nextMark]
    }
    if (marks.some((mark) => mark.type === 'code')) return marks
    if (marks.some((mark) => mark.type === nextMark.type)) return marks
    return [...marks, nextMark]
}

const createTextNode = (
    text: string,
    marks: TextMark[] = [],
): JSONContent | null =>
    text.length === 0
        ? null
        : { type: 'text', text, ...(marks.length > 0 ? { marks } : {}) }

const createInlineMathNode = (latex: string): JSONContent => ({
    type: 'inlineMath',
    attrs: { latex },
})
const createBlockMathNode = (latex: string): JSONContent => ({
    type: 'blockMath',
    attrs: { latex },
})

const convertInlineTokens = (
    tokens: Token[] | undefined,
    activeMarks: TextMark[] = [],
): JSONContent[] => {
    if (!tokens?.length) return []
    const content: JSONContent[] = []
    let pendingText = ''
    const flushPendingText = () => {
        const textNode = createTextNode(pendingText, activeMarks)
        if (textNode) content.push(textNode)
        pendingText = ''
    }
    for (const token of tokens) {
        switch (token.type) {
            case 'text':
                if (Array.isArray(token.tokens) && token.tokens.length > 0) {
                    flushPendingText()
                    content.push(
                        ...convertInlineTokens(token.tokens, activeMarks),
                    )
                } else pendingText += token.text
                break
            case 'escape':
                pendingText += token.text
                break
            case INLINE_MATH_TOKEN:
                flushPendingText()
                content.push(createInlineMathNode(token.text))
                break
            case 'strong':
                flushPendingText()
                content.push(
                    ...convertInlineTokens(
                        token.tokens,
                        addMark(activeMarks, { type: 'bold' }),
                    ),
                )
                break
            case 'em':
                flushPendingText()
                content.push(
                    ...convertInlineTokens(
                        token.tokens,
                        addMark(activeMarks, { type: 'italic' }),
                    ),
                )
                break
            case 'del':
                flushPendingText()
                content.push(
                    ...convertInlineTokens(
                        token.tokens,
                        addMark(activeMarks, { type: 'strike' }),
                    ),
                )
                break
            case 'codespan': {
                flushPendingText()
                const textNode = createTextNode(
                    token.text,
                    addMark(activeMarks, { type: 'code' }),
                )
                if (textNode) content.push(textNode)
                break
            }
            case 'br':
                flushPendingText()
                content.push({ type: 'hardBreak' })
                break
            case 'link':
                flushPendingText()
                content.push(
                    ...convertInlineTokens(
                        token.tokens,
                        addMark(activeMarks, {
                            type: 'link',
                            attrs: {
                                href: token.href,
                                ...(token.title ? { title: token.title } : {}),
                            },
                        }),
                    ),
                )
                break
            case 'image':
                // A block node; the enclosing block splits around it.
                flushPendingText()
                content.push({
                    type: 'image',
                    attrs: {
                        src: token.href,
                        alt: token.text || null,
                        title: token.title || null,
                    },
                })
                break
            case 'html':
                pendingText += token.text
                break
            default: {
                const genericToken = token as Tokens.Generic & { text?: string }
                if (Array.isArray(genericToken.tokens)) {
                    flushPendingText()
                    content.push(
                        ...convertInlineTokens(
                            genericToken.tokens,
                            activeMarks,
                        ),
                    )
                } else if (typeof genericToken.text === 'string') {
                    pendingText += genericToken.text
                }
            }
        }
    }
    flushPendingText()
    return content
}

const createParagraphNode = (
    content: JSONContent[],
    attrs?: Record<string, unknown>,
): JSONContent => ({
    type: 'paragraph',
    ...(attrs ? { attrs } : {}),
    ...(content.length > 0 ? { content } : {}),
})

const isBlankInlineRun = (nodes: JSONContent[]): boolean =>
    nodes.every((node) => node.type === 'text' && !node.text?.trim())

const createParagraphBlocks = (
    inlineContent: JSONContent[],
    attrs?: Record<string, unknown>,
): JSONContent[] => {
    const blocks: JSONContent[] = []
    let run: JSONContent[] = []
    const flushRun = () => {
        if (!isBlankInlineRun(run)) blocks.push(createParagraphNode(run, attrs))
        run = []
    }
    for (const node of inlineContent) {
        if (node.type === 'image') {
            flushRun()
            blocks.push(node)
        } else run.push(node)
    }
    flushRun()
    return blocks.length > 0 ? blocks : [createParagraphNode([], attrs)]
}

const convertInlineBlock = (token: {
    raw: string
    tokens?: Token[]
}): JSONContent[] => {
    const standaloneLatex = getStandaloneDisplayLatex(token.raw)
    return standaloneLatex
        ? [createBlockMathNode(standaloneLatex.text)]
        : createParagraphBlocks(
              convertInlineTokens(token.tokens ?? [token as Token]),
          )
}

function createReferenceNode(
    contentId: string,
    referenceNodeFormat: ReferenceNodeFormat,
): JSONContent {
    return {
        type:
            referenceNodeFormat === 'storage'
                ? 'memex-reference'
                : 'memex-inline-reference',
        attrs: { contentId },
    }
}

function replaceStoredReferenceTokens(
    node: JSONContent,
    referenceNodeFormat: ReferenceNodeFormat,
): JSONContent[] {
    if (node.type === 'codeBlock') return [node]
    if (node.type === 'text' && typeof node.text === 'string') {
        const parts: JSONContent[] = []
        let lastIndex = 0
        for (const match of node.text.matchAll(STORED_REFERENCE_TOKEN_REGEX)) {
            const contentId = match[1]?.trim()
            if (!contentId || match.index == null) continue
            if (match.index > lastIndex) {
                parts.push({
                    ...node,
                    text: node.text.slice(lastIndex, match.index),
                })
            }
            parts.push(createReferenceNode(contentId, referenceNodeFormat))
            lastIndex = match.index + match[0].length
        }
        if (lastIndex === 0) return [node]
        if (lastIndex < node.text.length) {
            parts.push({ ...node, text: node.text.slice(lastIndex) })
        }
        return parts
    }
    if (!Array.isArray(node.content)) return [node]
    return [
        {
            ...node,
            content: node.content.flatMap((child) =>
                replaceStoredReferenceTokens(child, referenceNodeFormat),
            ),
        },
    ]
}

function hasReferenceNode(node: JSONContent): boolean {
    return (
        node.type === 'memex-reference' ||
        node.type === 'memex-inline-reference' ||
        node.type === 'memex-block-reference' ||
        (Array.isArray(node.content) && node.content.some(hasReferenceNode))
    )
}

const convertBlockTokens = (tokens: Token[]): JSONContent[] =>
    tokens.flatMap(convertBlockToken)

const convertListItem = (
    item: Tokens.ListItem,
    type: 'listItem' | 'taskItem' = 'listItem',
): JSONContent => {
    const itemContent = convertBlockTokens(
        item.tokens.filter((token) => token.type !== 'checkbox'),
    )
    // List and task items must start with a paragraph.
    if (itemContent[0]?.type !== 'paragraph') {
        itemContent.unshift(createParagraphNode([]))
    }
    return {
        type,
        ...(type === 'taskItem'
            ? { attrs: { checked: item.checked === true } }
            : {}),
        content: itemContent,
    }
}

const convertTableCell = (
    cell: Tokens.TableCell,
    type: 'tableHeader' | 'tableCell',
): JSONContent => ({
    type,
    content: createParagraphBlocks(
        convertInlineTokens(cell.tokens),
        cell.align ? { textAlign: cell.align } : undefined,
    ),
})

function convertBlockToken(token: Token): JSONContent[] {
    switch (token.type) {
        case 'space':
            return []
        case 'heading': {
            const inlineContent = convertInlineTokens(token.tokens)
            const headingContent = inlineContent.filter(
                (node) => node.type !== 'image',
            )
            return [
                {
                    type: 'heading',
                    attrs: { level: token.depth },
                    ...(headingContent.length > 0
                        ? { content: headingContent }
                        : {}),
                },
                ...inlineContent.filter((node) => node.type === 'image'),
            ]
        }
        case 'list':
            if (token.items.some((item: Tokens.ListItem) => item.task)) {
                return [
                    {
                        type: 'taskList',
                        content: token.items.map((item: Tokens.ListItem) =>
                            convertListItem(item, 'taskItem'),
                        ),
                    },
                ]
            }
            return [
                {
                    type: token.ordered ? 'orderedList' : 'bulletList',
                    ...(token.ordered &&
                    typeof token.start === 'number' &&
                    token.start !== 1
                        ? { attrs: { start: token.start } }
                        : {}),
                    content: token.items.map((item: Tokens.ListItem) =>
                        convertListItem(item),
                    ),
                },
            ]
        case 'code':
            return [
                {
                    type: 'codeBlock',
                    ...(token.lang ? { attrs: { language: token.lang } } : {}),
                    content:
                        token.text.length > 0
                            ? [{ type: 'text', text: token.text }]
                            : undefined,
                },
            ]
        case BLOCK_MATH_TOKEN:
            return [createBlockMathNode(token.text)]
        case 'paragraph':
        case 'text':
            return convertInlineBlock(token)
        case 'blockquote': {
            if (!token.tokens) {
                throw new Error('Markdown blockquote is missing parsed content')
            }
            const content = convertBlockTokens(token.tokens)
            return [
                {
                    type: 'blockquote',
                    content:
                        content.length > 0
                            ? content
                            : [createParagraphNode([])],
                },
            ]
        }
        case 'hr':
            return [{ type: 'horizontalRule' }]
        case 'table':
            return [
                {
                    type: 'table',
                    content: [
                        {
                            type: 'tableRow',
                            content: token.header.map(
                                (cell: Tokens.TableCell) =>
                                    convertTableCell(cell, 'tableHeader'),
                            ),
                        },
                        ...token.rows.map((row: Tokens.TableCell[]) => ({
                            type: 'tableRow',
                            content: row.map((cell) =>
                                convertTableCell(cell, 'tableCell'),
                            ),
                        })),
                    ],
                },
            ]
        default: {
            const fallbackText =
                'text' in token && typeof token.text === 'string'
                    ? token.text
                    : token.raw
            return [
                createParagraphNode(
                    fallbackText.length > 0
                        ? convertInlineTokens([
                              {
                                  type: 'text',
                                  raw: fallbackText,
                                  text: fallbackText,
                              },
                          ])
                        : [],
                ),
            ]
        }
    }
}

export function convertMarkdownToEditorContent(
    markdown: string,
    options: {
        appendReferenceContentEntityIds?: string[]
        referenceNodeFormat?: ReferenceNodeFormat
    } = {},
): JSONContent[] {
    if (markdown.trim().length === 0) return []
    const content = convertBlockTokens(markdownLexer.lexer(markdown))
    const referenceNodeFormat = options.referenceNodeFormat ?? 'runtime'
    const convertedContent = (
        content.length > 0 ? content : [createParagraphNode([])]
    ).flatMap((node) => replaceStoredReferenceTokens(node, referenceNodeFormat))
    const referenceContentEntityIds = [
        ...new Set(
            (options.appendReferenceContentEntityIds ?? []).filter(
                (contentId) => contentId.trim().length > 0,
            ),
        ),
    ]
    if (
        referenceContentEntityIds.length === 0 ||
        convertedContent.some(hasReferenceNode)
    ) {
        return convertedContent
    }
    return [
        ...convertedContent,
        {
            type: 'paragraph',
            content: referenceContentEntityIds.map((contentId) =>
                createReferenceNode(contentId, referenceNodeFormat),
            ),
        },
    ]
}
