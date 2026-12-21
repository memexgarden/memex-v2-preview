import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'
import { extractHtmlChunks, extractHtmlText } from '../shared/html'
import {
    applyChunkContext,
    isMeaningfulContextText,
    normalizeContextText,
    normalizeForContextComparison,
} from '../shared/chunk-context'
import type { HtmlChunk } from '@app/common/features/page-interactions/html-parsing'

const WEB_CHUNK_MIN_CHARS = 300
const WEB_CHUNK_TARGET_CHARS = 1800
const WEB_CHUNK_MAX_CHARS = 3000
const WEB_CHUNK_OVERLAP_TARGET_CHARS = 240
const MAX_HEADING_CONTEXT_LEVELS = 3

type WebBodyBlock = {
    text: string
    elementType: HtmlChunk['elementType']
    headingPath: string[]
}

type WebPackedChunk = {
    anchorText: string
    searchText: string
    headingPath: string[]
    sourceElementTypes: HtmlChunk['elementType'][]
}

const HEADER_LEVEL_BY_ELEMENT_TYPE: Partial<
    Record<HtmlChunk['elementType'], number>
> = {
    header1: 1,
    header2: 2,
    header3: 3,
    header4: 4,
    header5: 5,
    header6: 6,
}

export async function extractWebFtsText(
    row: Record<string, unknown>,
): Promise<string> {
    const title = toTrimmedString(row.title)
    const description = toTrimmedString(row.description)
    const fullText = toTrimmedString(row.full_text)
    const bodyText =
        fullText.length > 0
            ? fullText
            : typeof row.html === 'string'
              ? await extractHtmlText(row.html)
              : ''

    return joinNonEmptyParts([title, description, bodyText])
}

export async function extractWebChunkTexts(
    row: Record<string, unknown>,
): Promise<string[]> {
    return (await extractWebChunks(row)).map((chunk) => chunk.text)
}

export async function extractWebChunks(
    row: Record<string, unknown>,
): Promise<HtmlChunk[]> {
    const title = toTrimmedString(row.title)
    const description = toTrimmedString(row.description)

    if (typeof row.html === 'string') {
        const chunks = buildContextualWebChunks({
            rawChunks: await extractHtmlChunks(row.html),
            title,
        })
        return [
            ...buildDescriptionChunks({
                title,
                description,
                bodyChunks: chunks,
            }),
            ...chunks,
        ]
    }

    const fullText = toTrimmedString(row.full_text)
    const chunks: HtmlChunk[] =
        fullText.length > 0
            ? [
                  {
                      elementType: 'paragraph',
                      anchorText: fullText,
                      text: applyWebChunkContext({
                          title,
                          headingPath: [],
                          bodyText: fullText,
                      }),
                  },
              ]
            : []
    return [
        ...buildDescriptionChunks({
            title,
            description,
            bodyChunks: chunks,
        }),
        ...chunks,
    ]
}

export async function extractWebEmbedText(
    row: Record<string, unknown>,
): Promise<string> {
    return extractWebFtsText(row)
}

export async function extractWebRerankText(
    row: Record<string, unknown>,
): Promise<string> {
    const title = toTrimmedString(row.title)
    const fullText = toTrimmedString(row.full_text)

    if (fullText.length > 0) {
        return joinNonEmptyParts([title, fullText])
    }

    return extractWebFtsText(row)
}

function buildContextualWebChunks(params: {
    rawChunks: HtmlChunk[]
    title: string
}): HtmlChunk[] {
    const bodyBlocks = buildWebBodyBlocks(params.rawChunks)
    if (bodyBlocks.length === 0) {
        return params.rawChunks
            .filter((chunk) => chunk.text.trim().length > 0)
            .map((chunk) => ({
                ...chunk,
                anchorText: chunk.anchorText ?? chunk.text,
                text: applyWebChunkContext({
                    title: params.title,
                    headingPath: chunk.headingPath ?? [],
                    bodyText: chunk.text,
                }),
            }))
    }

    return packWebBodyBlocks(bodyBlocks).map((chunk) => ({
        elementType: chunk.sourceElementTypes[0] ?? 'paragraph',
        anchorText: chunk.anchorText,
        text: applyWebChunkContext({
            title: params.title,
            headingPath: chunk.headingPath,
            bodyText: chunk.searchText,
        }),
        headingPath: chunk.headingPath,
        sourceElementTypes: chunk.sourceElementTypes,
    }))
}

function buildDescriptionChunks(params: {
    title: string
    description: string
    bodyChunks: HtmlChunk[]
}): HtmlChunk[] {
    const description = normalizeWebChunkText(params.description)
    if (description.length === 0) {
        return []
    }

    const normalizedDescription = normalizeForContextComparison(description)
    if (
        normalizedDescription === normalizeForContextComparison(params.title) ||
        params.bodyChunks.some((chunk) =>
            normalizeForContextComparison(
                chunk.anchorText ?? chunk.text,
            ).includes(normalizedDescription),
        )
    ) {
        return []
    }

    return [
        {
            elementType: 'paragraph',
            anchorText: description,
            text: applyWebChunkContext({
                title: params.title,
                headingPath: [],
                bodyText: `Description: ${description}`,
            }),
            sourceElementTypes: ['paragraph'],
        },
    ]
}

function buildWebBodyBlocks(rawChunks: HtmlChunk[]): WebBodyBlock[] {
    const headingStack: string[] = []
    const blocks: WebBodyBlock[] = []

    for (const chunk of rawChunks) {
        const text = normalizeWebChunkText(chunk.text)
        if (text.length === 0) {
            continue
        }

        const headingLevel = HEADER_LEVEL_BY_ELEMENT_TYPE[chunk.elementType]
        if (headingLevel != null) {
            headingStack.length = headingLevel - 1
            headingStack[headingLevel - 1] = text
            continue
        }

        blocks.push({
            text,
            elementType: chunk.elementType,
            headingPath: normalizeHeadingPath(headingStack),
        })
    }

    return blocks
}

function packWebBodyBlocks(blocks: WebBodyBlock[]): WebPackedChunk[] {
    const packedChunks: WebPackedChunk[] = []
    let current: WebPackedChunk | null = null

    const flushCurrent = () => {
        if (!current || current.anchorText.trim().length === 0) {
            current = null
            return
        }

        packedChunks.push(current)
        current = null
    }

    for (const block of blocks) {
        const segments = splitOversizeWebBlock(block.text)
        for (const segment of segments) {
            const nextBlock = {
                ...block,
                text: segment,
            }

            if (!current) {
                current = toPackedChunk(nextBlock)
                continue
            }

            const sameSection = areStringArraysEqual(
                current.headingPath,
                nextBlock.headingPath,
            )
            const combinedText = joinWebChunkTexts(
                current.anchorText,
                nextBlock.text,
            )
            const combinedLength = combinedText.length
            const shouldStartNewChunk =
                !sameSection ||
                (combinedLength > WEB_CHUNK_TARGET_CHARS &&
                    current.anchorText.length >= WEB_CHUNK_MIN_CHARS) ||
                combinedLength > WEB_CHUNK_MAX_CHARS

            if (shouldStartNewChunk) {
                const previousChunk = current
                flushCurrent()
                current = toPackedChunk(nextBlock, {
                    overlapText: sameSection
                        ? buildWebChunkOverlapText(previousChunk.anchorText)
                        : '',
                })
                continue
            }

            current = {
                anchorText: combinedText,
                searchText: joinWebChunkTexts(
                    current.searchText,
                    nextBlock.text,
                ),
                headingPath: current.headingPath,
                sourceElementTypes: mergeElementTypes(
                    current.sourceElementTypes,
                    nextBlock.elementType,
                ),
            }
        }
    }

    flushCurrent()
    return packedChunks
}

function toPackedChunk(
    block: WebBodyBlock,
    options: { overlapText?: string } = {},
): WebPackedChunk {
    const overlapText = normalizeWebChunkText(options.overlapText ?? '')
    return {
        anchorText: block.text,
        searchText:
            overlapText.length > 0
                ? joinWebChunkTexts(overlapText, block.text)
                : block.text,
        headingPath: block.headingPath,
        sourceElementTypes: [block.elementType],
    }
}

function buildWebChunkOverlapText(text: string): string {
    const normalized = normalizeWebChunkText(text)
    if (normalized.length <= WEB_CHUNK_OVERLAP_TARGET_CHARS) {
        return normalized
    }

    const tail = normalized.slice(-WEB_CHUNK_OVERLAP_TARGET_CHARS * 2)
    const preferredBoundaries = [
        '\n\n',
        '\n',
        '. ',
        '! ',
        '? ',
        '; ',
        ', ',
        ' ',
    ]
    for (const boundary of preferredBoundaries) {
        const boundaryIndex = tail.indexOf(boundary)
        if (boundaryIndex >= 0) {
            const overlap = normalizeWebChunkText(
                tail.slice(boundaryIndex + boundary.length),
            )
            if (
                overlap.length >= Math.floor(WEB_CHUNK_OVERLAP_TARGET_CHARS / 2)
            ) {
                return overlap
            }
        }
    }

    return normalizeWebChunkText(
        normalized.slice(-WEB_CHUNK_OVERLAP_TARGET_CHARS),
    )
}

function splitOversizeWebBlock(text: string): string[] {
    const normalized = normalizeWebChunkText(text)
    if (normalized.length <= WEB_CHUNK_MAX_CHARS) {
        return [normalized]
    }

    const segments: string[] = []
    let remainingText = normalized

    while (remainingText.length > WEB_CHUNK_MAX_CHARS) {
        const splitIndex = findWebSplitIndex(remainingText)
        const head = normalizeWebChunkText(remainingText.slice(0, splitIndex))
        if (head.length === 0) {
            break
        }

        segments.push(head)
        remainingText = normalizeWebChunkText(remainingText.slice(splitIndex))
    }

    if (remainingText.length > 0) {
        segments.push(remainingText)
    }

    return segments
}

function findWebSplitIndex(text: string): number {
    const idealLimit = Math.min(WEB_CHUNK_TARGET_CHARS, WEB_CHUNK_MAX_CHARS)
    const slice = text.slice(0, WEB_CHUNK_MAX_CHARS + 1)
    const preferredBoundaries = [
        '\n\n',
        '\n',
        '. ',
        '! ',
        '? ',
        '; ',
        ', ',
        ' ',
    ]

    for (const boundary of preferredBoundaries) {
        const boundaryIndex = slice.lastIndexOf(boundary, idealLimit)
        if (boundaryIndex > Math.floor(WEB_CHUNK_MAX_CHARS * 0.5)) {
            return boundaryIndex + boundary.length
        }
    }

    return WEB_CHUNK_MAX_CHARS
}

function applyWebChunkContext(params: {
    title: string
    headingPath: string[]
    bodyText: string
}): string {
    const title = normalizeContextText(params.title)
    const headingPath = normalizeHeadingPath(params.headingPath).filter(
        (heading) =>
            normalizeForContextComparison(heading) !==
            normalizeForContextComparison(title),
    )

    return applyChunkContext({
        contextLines: [
            { label: 'Title', value: title, minLength: 3, skipGeneric: true },
            {
                label: 'Section',
                value: headingPath.join(' > '),
                minLength: 3,
                skipGeneric: true,
            },
        ],
        bodyText: params.bodyText,
    })
}

function normalizeHeadingPath(headingPath: string[]): string[] {
    const normalized = headingPath.map(normalizeContextText).filter((heading) =>
        isMeaningfulContextText({
            value: heading,
            minLength: 3,
            skipGeneric: true,
        }),
    )

    return normalized.slice(-MAX_HEADING_CONTEXT_LEVELS)
}

function normalizeWebChunkText(text: string): string {
    return text.replace(/\r\n/g, '\n').trim()
}

function areStringArraysEqual(first: string[], second: string[]): boolean {
    return (
        first.length === second.length &&
        first.every((value, index) => value === second[index])
    )
}

function joinWebChunkTexts(first: string, second: string): string {
    const separator = first.endsWith('\n') ? '\n' : '\n\n'
    return `${first}${separator}${second}`
}

function mergeElementTypes(
    existing: HtmlChunk['elementType'][],
    next: HtmlChunk['elementType'],
): HtmlChunk['elementType'][] {
    return existing.includes(next) ? existing : [...existing, next]
}
