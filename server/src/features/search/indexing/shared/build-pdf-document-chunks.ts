import type { PdfDocumentPage } from '@app/common/features/page-interactions/types'

const DEFAULT_MIN_CHUNK_CHARS = 1000
const DEFAULT_TARGET_CHUNK_CHARS = 2200
const DEFAULT_MAX_CHUNK_CHARS = 3000

type ChunkUnit = {
    pageStart: number
    pageEnd: number
    text: string
    charCount: number
}

export type BuiltPdfChunk = {
    index: number
    pageStart: number
    pageEnd: number
    text: string
    charCount: number
    tokenEstimate: number
}

export function buildPdfDocumentChunks(params: {
    pages: PdfDocumentPage[]
    minChunkChars?: number
    targetChunkChars?: number
    maxChunkChars?: number
}): BuiltPdfChunk[] {
    const minChunkChars = params.minChunkChars ?? DEFAULT_MIN_CHUNK_CHARS
    const targetChunkChars =
        params.targetChunkChars ?? DEFAULT_TARGET_CHUNK_CHARS
    const maxChunkChars = params.maxChunkChars ?? DEFAULT_MAX_CHUNK_CHARS
    const chunkUnits = params.pages
        .slice()
        .sort((a, b) => a.pageNumber - b.pageNumber)
        .flatMap((page) =>
            splitPageIntoUnits({
                pageNumber: page.pageNumber,
                text: page.text,
                targetChunkChars,
                maxChunkChars,
            }),
        )
        .filter((unit) => unit.charCount > 0)

    const chunks: BuiltPdfChunk[] = []
    let currentChunk: ChunkUnit | null = null

    for (const unit of chunkUnits) {
        if (currentChunk == null) {
            currentChunk = { ...unit }
            continue
        }

        const combinedText = joinChunkTexts({
            first: currentChunk.text,
            second: unit.text,
        })
        const combinedCharCount = combinedText.length
        const shouldMerge =
            (currentChunk.charCount < minChunkChars &&
                combinedCharCount <= maxChunkChars) ||
            combinedCharCount <= targetChunkChars

        if (shouldMerge) {
            currentChunk = {
                pageStart: currentChunk.pageStart,
                pageEnd: unit.pageEnd,
                text: combinedText,
                charCount: combinedCharCount,
            }
            continue
        }

        chunks.push(
            toPdfDocumentChunk({ chunk: currentChunk, index: chunks.length }),
        )
        currentChunk = { ...unit }
    }

    if (currentChunk != null) {
        chunks.push(
            toPdfDocumentChunk({ chunk: currentChunk, index: chunks.length }),
        )
    }

    return chunks
}

function splitPageIntoUnits(params: {
    pageNumber: number
    text: string
    targetChunkChars: number
    maxChunkChars: number
}): ChunkUnit[] {
    const text = normalizeChunkText(params.text)
    if (!text) {
        return []
    }

    const rawBlocks = splitMarkdownIntoBlocks(text)
    const blocks = rawBlocks.length > 0 ? rawBlocks : [text]

    return blocks.flatMap((blockText) => {
        if (blockText.length <= params.maxChunkChars) {
            return [
                {
                    pageStart: params.pageNumber,
                    pageEnd: params.pageNumber,
                    text: blockText,
                    charCount: blockText.length,
                },
            ]
        }

        const oversizeSegments = splitOversizeBlock({
            text: blockText,
            targetChunkChars: params.targetChunkChars,
            maxChunkChars: params.maxChunkChars,
        })

        return oversizeSegments.map((segment) => ({
            pageStart: params.pageNumber,
            pageEnd: params.pageNumber,
            text: segment,
            charCount: segment.length,
        }))
    })
}

function splitOversizeBlock(params: {
    text: string
    targetChunkChars: number
    maxChunkChars: number
}): string[] {
    const segments: string[] = []
    let remainingText = normalizeChunkText(params.text)

    while (remainingText.length > params.maxChunkChars) {
        const splitIndex = findSplitIndex({
            text: remainingText,
            idealChunkChars: params.targetChunkChars,
            maxChunkChars: params.maxChunkChars,
        })
        const head = normalizeChunkText(remainingText.slice(0, splitIndex))
        if (head.length === 0) {
            break
        }

        segments.push(head)
        remainingText = normalizeChunkText(remainingText.slice(splitIndex))
    }

    if (remainingText.length > 0) {
        segments.push(remainingText)
    }

    return segments
}

function findSplitIndex(params: {
    text: string
    idealChunkChars: number
    maxChunkChars: number
}): number {
    const idealLimit = Math.min(params.idealChunkChars, params.maxChunkChars)
    const slice = params.text.slice(0, params.maxChunkChars + 1)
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
        if (boundaryIndex > Math.floor(params.maxChunkChars * 0.5)) {
            return boundaryIndex + boundary.length
        }
    }

    return params.maxChunkChars
}

function normalizeChunkText(text: string): string {
    return text.replace(/\r\n/g, '\n').trim()
}

function splitMarkdownIntoBlocks(text: string): string[] {
    const normalized = normalizeChunkText(text)
    if (normalized.length === 0) {
        return []
    }

    return normalized
        .split(/\n\s*\n+/)
        .map((block) => block.trim())
        .filter((block) => block.length > 0)
}

function joinChunkTexts(params: { first: string; second: string }): string {
    const separator = params.first.endsWith('\n') ? '\n' : '\n\n'
    return `${params.first}${separator}${params.second}`
}

function toPdfDocumentChunk(params: {
    chunk: ChunkUnit
    index: number
}): BuiltPdfChunk {
    return {
        index: params.index,
        pageStart: params.chunk.pageStart,
        pageEnd: params.chunk.pageEnd,
        text: params.chunk.text,
        charCount: params.chunk.charCount,
        tokenEstimate: Math.ceil(params.chunk.charCount / 4),
    }
}
