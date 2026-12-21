import {
    getPromptReferenceMatchNumber,
    PROMPT_OR_STORED_REFERENCE_TOKEN_REGEX,
} from '@app/common/features/ai-chat/utils/reference-tokens'

export interface BlockSegment {
    type: 'text' | 'reference'
    content: string
    refId?: number
    contentId?: string
}

export interface CompletedBlock {
    type: 'paragraph' | 'heading' | 'list' | 'code'
    segments: BlockSegment[]
    markdown: string
}

/**
 * Buffers markdown stream and detects complete blocks.
 * Returns completed blocks for immediate rendering while buffering incomplete content.
 */
export class MarkdownStreamBuffer {
    private buffer: string = ''
    private lastProcessedIndex: number = 0

    private isTaskListLineStart(text: string): boolean {
        return /^(\s*)[-*+]\s+\[[ xX]\](\s+|$)/.test(text)
    }

    private isUnorderedListLineStart(text: string): boolean {
        return /^(\s*)[-*+]\s+/.test(text)
    }

    private isOrderedListLineStart(text: string): boolean {
        return /^(\s*)\d+\.\s+/.test(text)
    }

    private isListLineStart(text: string): boolean {
        return (
            this.isTaskListLineStart(text) ||
            this.isUnorderedListLineStart(text) ||
            this.isOrderedListLineStart(text)
        )
    }

    append(token: string): CompletedBlock[] {
        this.buffer += token
        return this.extractCompletedBlocks()
    }

    /**
     * Extracts completed blocks from the buffer.
     * A block is considered complete when followed by:
     * - First newline after a heading
     * - Blank line or start of a different block type after a paragraph or list
     * - Closing fence for a code block
     * - End of buffer (when flushing)
     */
    private extractCompletedBlocks(): CompletedBlock[] {
        const completedBlocks: CompletedBlock[] = []
        let currentIndex = this.lastProcessedIndex

        while (currentIndex < this.buffer.length) {
            const remaining = this.buffer.substring(currentIndex)

            if (remaining.match(/^#{1,6}\s+/)) {
                const blockEnd = this.findBlockEnd(currentIndex, 'heading')
                if (blockEnd !== -1) {
                    const blockText = this.buffer.substring(
                        currentIndex,
                        blockEnd,
                    )
                    completedBlocks.push(this.createBlock(blockText, 'heading'))
                    currentIndex = blockEnd
                    this.lastProcessedIndex = currentIndex
                    continue
                } else {
                    break // Wait for more content
                }
            }

            // Check for list item (including task-list syntax like "- [ ]")
            if (this.isListLineStart(remaining)) {
                const blockEnd = this.findBlockEnd(currentIndex, 'list')
                if (blockEnd !== -1) {
                    const blockText = this.buffer.substring(
                        currentIndex,
                        blockEnd,
                    )
                    completedBlocks.push(this.createBlock(blockText, 'list'))
                    currentIndex = blockEnd
                    this.lastProcessedIndex = currentIndex
                    continue
                } else {
                    break // Wait for more content
                }
            }

            if (remaining.startsWith('```')) {
                const blockEnd = this.findCodeBlockEnd(currentIndex)
                if (blockEnd !== -1) {
                    const blockText = this.buffer.substring(
                        currentIndex,
                        blockEnd,
                    )
                    completedBlocks.push(this.createBlock(blockText, 'code'))
                    currentIndex = blockEnd
                    this.lastProcessedIndex = currentIndex
                    continue
                } else {
                    break // Wait for closing ```
                }
            }

            const blockEnd = this.findBlockEnd(currentIndex, 'paragraph')
            if (blockEnd !== -1) {
                const blockText = this.buffer.substring(currentIndex, blockEnd)
                if (blockText.trim().length > 0) {
                    completedBlocks.push(
                        this.createBlock(blockText, 'paragraph'),
                    )
                }
                currentIndex = blockEnd
                this.lastProcessedIndex = currentIndex
                continue
            } else {
                break // Wait for more content
            }
        }

        return completedBlocks
    }

    /**
     * Finds the end of a block based on its type.
     * Returns -1 if block is incomplete.
     */
    private findBlockEnd(
        startIndex: number,
        blockType: 'paragraph' | 'heading' | 'list',
    ): number {
        let i = startIndex

        if (blockType === 'heading') {
            const newlineIndex = this.buffer.indexOf('\n', i)
            if (newlineIndex === -1) return -1
            return newlineIndex + 1
        }

        // For lists, continue until double newline or different block type
        if (blockType === 'list') {
            let lineStart = i
            while (true) {
                const newlineIndex = this.buffer.indexOf('\n', lineStart)
                if (newlineIndex === -1) return -1

                const nextLineStart = newlineIndex + 1
                if (nextLineStart >= this.buffer.length) {
                    // End of buffer - wait for more
                    return -1
                }

                const nextLine = this.buffer.substring(nextLineStart)

                if (nextLine.startsWith('\n')) {
                    return nextLineStart + 1
                }

                if (!this.isListLineStart(nextLine)) {
                    return newlineIndex + 1
                }

                lineStart = newlineIndex + 1
            }
        }

        // For paragraphs, end at double newline or different block type
        while (i < this.buffer.length) {
            const char = this.buffer[i]

            if (char === '\n') {
                if (i + 1 < this.buffer.length && this.buffer[i + 1] === '\n') {
                    return i + 2
                }

                if (i + 1 < this.buffer.length) {
                    const nextLine = this.buffer.substring(i + 1)
                    if (
                        nextLine.match(/^#{1,6}\s+/) ||
                        this.isListLineStart(nextLine) ||
                        nextLine.startsWith('```')
                    ) {
                        return i + 1
                    }
                }
            }

            i++
        }

        return -1
    }

    private findCodeBlockEnd(startIndex: number): number {
        const firstNewline = this.buffer.indexOf('\n', startIndex + 3)
        if (firstNewline === -1) return -1

        const closingIndex = this.buffer.indexOf('```', firstNewline)
        if (closingIndex === -1) return -1

        // Return position after closing ``` and newline
        const newlineAfter = this.buffer.indexOf('\n', closingIndex + 3)
        return newlineAfter !== -1 ? newlineAfter + 1 : closingIndex + 3
    }

    /**
     * Creates a block with segments (text and references separated).
     */
    private createBlock(
        markdown: string,
        type: CompletedBlock['type'],
    ): CompletedBlock {
        if (type === 'code') {
            return {
                type,
                segments: [{ type: 'text', content: markdown }],
                markdown,
            }
        }

        const segments: BlockSegment[] = []
        const referencePattern = new RegExp(
            PROMPT_OR_STORED_REFERENCE_TOKEN_REGEX.source,
            'g',
        )
        let lastIndex = 0
        let match: RegExpExecArray | null

        // Split markdown into text and reference segments
        while ((match = referencePattern.exec(markdown)) !== null) {
            if (match.index > lastIndex) {
                segments.push({
                    type: 'text',
                    content: markdown.substring(lastIndex, match.index),
                })
            }

            const numericRefId = getPromptReferenceMatchNumber(match)
            const contentId =
                typeof match[3] === 'string' && match[3].length > 0
                    ? match[3]
                    : undefined

            segments.push({
                type: 'reference',
                content: match[0],
                ...(numericRefId != null ? { refId: numericRefId } : {}),
                ...(contentId != null ? { contentId } : {}),
            })

            lastIndex = match.index + match[0].length
        }

        if (lastIndex < markdown.length) {
            segments.push({
                type: 'text',
                content: markdown.substring(lastIndex),
            })
        }

        if (segments.length === 0) {
            segments.push({
                type: 'text',
                content: markdown,
            })
        }

        return {
            type,
            segments,
            markdown,
        }
    }

    /**
     * Gets any remaining incomplete content for preview purposes.
     */
    getIncompleteContent(): string {
        return this.buffer.substring(this.lastProcessedIndex)
    }

    getFullContent(): string {
        return this.buffer
    }

    /**
     * Returns the current stream without unfinished inline Markdown syntax.
     * Normal text can therefore render immediately without exposing partial
     * references, links, or decorations as literal text.
     */
    getSafePreviewContent(): string {
        const syntaxSafeContent = this.buffer.slice(
            0,
            getIncompleteInlineSyntaxStart(this.buffer),
        )
        return syntaxSafeContent.slice(
            0,
            getIncompleteWordStart(syntaxSafeContent),
        )
    }

    flush(): CompletedBlock[] {
        const remaining = this.buffer.substring(this.lastProcessedIndex)
        if (remaining.trim().length === 0) {
            return []
        }

        const trimmed = remaining.trim()
        const blockType = this.isListLineStart(trimmed) ? 'list' : 'paragraph'
        const block = this.createBlock(trimmed, blockType)
        this.lastProcessedIndex = this.buffer.length
        return [block]
    }

    reset(): void {
        this.buffer = ''
        this.lastProcessedIndex = 0
    }
}

function getIncompleteWordStart(value: string): number {
    const trailingWord = value.match(
        /[\p{L}\p{N}\p{M}](?:[\p{L}\p{N}\p{M}'’-]*)$/u,
    )
    return trailingWord?.index ?? value.length
}

function getIncompleteInlineSyntaxStart(value: string): number {
    const incompleteStarts = [
        getIncompleteContentReferenceStart(value),
        getIncompleteLinkStart(value),
        getUnclosedDelimiterStart(value, '```'),
        getUnclosedDelimiterStart(value, '**'),
        getUnclosedDelimiterStart(value, '__'),
        getUnclosedDelimiterStart(value, '~~'),
        getUnclosedSingleDelimiterStart(value, '*'),
        getUnclosedSingleDelimiterStart(value, '_'),
        getUnclosedDelimiterStart(value, '`'),
    ].filter((start): start is number => start != null)

    return incompleteStarts.length > 0
        ? Math.min(...incompleteStarts)
        : value.length
}

function getIncompleteContentReferenceStart(value: string): number | undefined {
    const starts = [value.lastIndexOf('{{'), value.lastIndexOf('{')].filter(
        (start) => start >= 0,
    )
    const incompleteStarts = starts.filter((start) => {
        const trailing = value.slice(start)
        return (
            '{{content:'.startsWith(trailing) ||
            /^\{\{content:[^}]*\}?$/.test(trailing)
        )
    })

    return incompleteStarts.length > 0
        ? Math.min(...incompleteStarts)
        : undefined
}

function getIncompleteLinkStart(value: string): number | undefined {
    const start = value.lastIndexOf('[')
    if (start < 0 || value[start + 1] === '[') {
        return undefined
    }

    const closingLabel = value.indexOf(']', start + 1)
    if (closingLabel < 0) {
        return start
    }

    if (value[closingLabel + 1] !== '(') {
        return undefined
    }

    return value.indexOf(')', closingLabel + 2) < 0 ? start : undefined
}

function getUnclosedDelimiterStart(
    value: string,
    delimiter: string,
): number | undefined {
    if (delimiter === '`') {
        const fenceStart = getUnclosedDelimiterStart(value, '```')
        if (fenceStart != null) {
            return fenceStart
        }
    }

    let openStart: number | undefined
    let index = 0
    while (index < value.length) {
        const delimiterIndex = value.indexOf(delimiter, index)
        if (delimiterIndex < 0) {
            break
        }
        if (value[delimiterIndex - 1] === '\\') {
            index = delimiterIndex + delimiter.length
            continue
        }
        if (openStart == null) {
            openStart = delimiterIndex
        } else {
            openStart = undefined
        }
        index = delimiterIndex + delimiter.length
    }

    return openStart
}

function getUnclosedSingleDelimiterStart(
    value: string,
    delimiter: '*' | '_',
): number | undefined {
    let openStart: number | undefined

    for (let index = 0; index < value.length; index += 1) {
        if (
            value[index] !== delimiter ||
            value[index - 1] === '\\' ||
            value[index - 1] === delimiter ||
            value[index + 1] === delimiter
        ) {
            continue
        }
        if (delimiter === '_' && /[\w]/.test(value[index - 1] ?? '')) {
            continue
        }
        if (
            delimiter === '*' &&
            (index === 0 || value[index - 1] === '\n') &&
            /\s/.test(value[index + 1] ?? '')
        ) {
            continue
        }

        openStart = openStart == null ? index : undefined
    }

    return openStart
}
