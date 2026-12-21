import type { TwitterVideoTranscriptGroup } from '@app/common/features/twitter/utils/video-transcripts'
import { clusterTranscript } from '@app/common/features/youtube/utils/cluster-transcript'
import { resolveSpeakerNameFromSpeakerIds } from '@app/common/features/youtube/utils/speaker-ids'
import type { TranscriptSegment } from '@app/common/features/youtube/types'
import type { SpeakerIdsMap } from '@app/common/features/page-interactions/types'

const DEFAULT_MAX_REPLY_LENGTH = 250
const TWITTER_REPLY_THREAD_SPLIT_THRESHOLD = 24_000
const TWITTER_REPLY_CHARACTER_LIMIT = 25_000
const TRANSCRIPT_BLOCK_MIN_DURATION_SECONDS = 25
const TRANSCRIPT_BLOCK_MAX_DURATION_SECONDS = 40
const TRANSCRIPT_HEADER = "Here's your transcript:"

export type TranscriptReplyBlock = {
    timestamp: string
    text: string
    speakerName?: string
}

export type TranscriptReplyBlockGroup = {
    videoIndex: number
    blocks: TranscriptReplyBlock[]
}

function normalizeWhitespace(value: string): string {
    return value.replace(/\s+/g, ' ').trim()
}

function normalizeFooterText(value: string): string {
    return value
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .join('\n')
}

function formatTimestamp(seconds: number): string {
    const totalSeconds = Math.max(0, Math.floor(seconds))
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    const remainingSeconds = totalSeconds % 60

    if (hours > 0) {
        return `${hours.toString().padStart(2, '0')}:${minutes
            .toString()
            .padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`
    }

    return `${minutes.toString().padStart(2, '0')}:${remainingSeconds
        .toString()
        .padStart(2, '0')}`
}

function splitLongUnit(value: string, maxLength: number): string[] {
    const normalized = normalizeWhitespace(value)
    if (normalized.length <= maxLength) {
        return [normalized]
    }

    const words = normalized.split(' ')
    const chunks: string[] = []
    let current = ''

    for (const word of words) {
        if (word.length > maxLength) {
            if (current) {
                chunks.push(current)
                current = ''
            }
            for (const character of word) {
                if (current && current.length + character.length > maxLength) {
                    chunks.push(current)
                    current = ''
                }
                current += character
            }
            continue
        }

        const candidate = current ? `${current} ${word}` : word
        if (candidate.length > maxLength && current) {
            chunks.push(current)
            current = word
            continue
        }
        current = candidate
    }

    if (current) {
        chunks.push(current)
    }

    return chunks
}

function buildBlocksForSpeakerRun(params: {
    segments: TranscriptSegment[]
    speakerName?: string
}): TranscriptReplyBlock[] {
    return clusterTranscript({
        transcript: params.segments,
        minDuration: TRANSCRIPT_BLOCK_MIN_DURATION_SECONDS,
        maxDuration: TRANSCRIPT_BLOCK_MAX_DURATION_SECONDS,
    }).map((block) => ({
        timestamp: formatTimestamp(block.offset),
        text: normalizeWhitespace(block.text),
        ...(params.speakerName ? { speakerName: params.speakerName } : {}),
    }))
}

function buildTranscriptBlocks(params: {
    segments: TranscriptSegment[]
    speakerIds?: SpeakerIdsMap
}): TranscriptReplyBlock[] {
    const normalizedSegments = params.segments
        .map((segment) => ({
            ...segment,
            text: normalizeWhitespace(segment.text),
        }))
        .filter((segment) => segment.text.length > 0)

    if (!normalizedSegments.length) {
        return []
    }

    const runs: Array<{
        speakerName?: string
        segments: TranscriptSegment[]
    }> = []
    for (const segment of normalizedSegments) {
        const speakerName =
            resolveSpeakerNameFromSpeakerIds(
                params.speakerIds,
                segment.speakerId,
            ) ?? undefined
        const currentRun = runs[runs.length - 1]
        if (currentRun && currentRun.speakerName === speakerName) {
            currentRun.segments.push(segment)
            continue
        }
        runs.push({ speakerName, segments: [segment] })
    }

    return runs.flatMap((run) => buildBlocksForSpeakerRun(run))
}

function splitIntoParagraphs(value: string): string[] {
    return value
        .split(/\n{2,}/)
        .map((paragraph) => paragraph.trim())
        .filter((paragraph) => paragraph.length > 0)
}

function normalizeReplyUnits(units: string[], maxLength: number): string[] {
    return units.flatMap((unit) => {
        const trimmedUnit = unit.trim()
        if (!trimmedUnit) {
            return []
        }

        return trimmedUnit.length <= maxLength
            ? [trimmedUnit]
            : splitLongUnit(trimmedUnit, maxLength)
    })
}

function chunkReplyUnitsWithFirstPrefix(
    units: string[],
    options: {
        maxLength: number
        separator?: string
        firstPrefix: string
    },
): string[] {
    const separator = options.separator ?? ' '
    const pendingUnits = normalizeReplyUnits(units, options.maxLength)

    const replies: string[] = []
    let currentUnits: string[] = []
    let currentPrefix = options.firstPrefix

    while (pendingUnits.length > 0) {
        const unit = pendingUnits.shift()
        if (!unit) {
            continue
        }

        const candidateBody = currentUnits.length
            ? `${currentUnits.join(separator)}${separator}${unit}`
            : unit
        const candidateReply = `${currentPrefix}${candidateBody}`

        if (candidateReply.length <= options.maxLength) {
            currentUnits.push(unit)
            continue
        }

        if (currentUnits.length > 0) {
            replies.push(`${currentPrefix}${currentUnits.join(separator)}`)
            currentUnits = []
            currentPrefix = ''
            pendingUnits.unshift(unit)
            continue
        }

        const availableLength = Math.max(
            1,
            options.maxLength - currentPrefix.length,
        )
        const splitUnits = splitLongUnit(unit, availableLength)
        const firstUnit = splitUnits.shift()

        if (firstUnit?.length) {
            replies.push(`${currentPrefix}${firstUnit}`)
        }

        currentPrefix = ''
        if (splitUnits.length > 0) {
            pendingUnits.unshift(...splitUnits)
        }
    }

    if (currentUnits.length > 0) {
        replies.push(`${currentPrefix}${currentUnits.join(separator)}`)
    }

    return replies
}

export function chunkReplyUnits(
    units: string[],
    options?: {
        maxLength?: number
        separator?: string
        maxUnitsPerChunk?: number
    },
): string[] {
    const maxLength = options?.maxLength ?? DEFAULT_MAX_REPLY_LENGTH
    const separator = options?.separator ?? ' '
    const maxUnitsPerChunk =
        options?.maxUnitsPerChunk ?? Number.MAX_SAFE_INTEGER
    const normalizedUnits = normalizeReplyUnits(units, maxLength)

    const replies: string[] = []
    let currentUnits: string[] = []

    for (const unit of normalizedUnits) {
        const candidateUnits = [...currentUnits, unit]
        const candidate = candidateUnits.join(separator)
        const exceedsMaxLength = candidate.length > maxLength
        const exceedsMaxUnits = candidateUnits.length > maxUnitsPerChunk

        if ((exceedsMaxLength || exceedsMaxUnits) && currentUnits.length > 0) {
            replies.push(currentUnits.join(separator))
            currentUnits = [unit]
            continue
        }

        currentUnits = candidateUnits
    }

    if (currentUnits.length > 0) {
        replies.push(currentUnits.join(separator))
    }

    return replies
}

export function appendFooterToLastReply(
    replies: string[],
    footer: string,
    maxLength: number = DEFAULT_MAX_REPLY_LENGTH,
): string[] {
    if (!replies.length) {
        return replies
    }

    const normalizedFooter = normalizeFooterText(footer)
    if (!normalizedFooter) {
        return replies
    }

    const lastReply = replies[replies.length - 1]
    const footerSeparator = '\n\n'
    const combined = `${lastReply}${footerSeparator}${normalizedFooter}`

    if (combined.length <= maxLength) {
        return [...replies.slice(0, -1), combined]
    }

    return [...replies, normalizedFooter]
}

export function splitTranscriptRepliesForThread(replies: string[]): string[] {
    return replies.flatMap((reply) => {
        const normalizedReply = reply.trim()
        if (!normalizedReply) {
            return []
        }

        if (normalizedReply.length <= TWITTER_REPLY_THREAD_SPLIT_THRESHOLD) {
            return [normalizedReply]
        }

        const paragraphs = splitIntoParagraphs(normalizedReply)
        const [header, ...bodyParagraphs] = paragraphs

        if (!header || bodyParagraphs.length === 0) {
            return chunkReplyUnits([normalizedReply], {
                maxLength: TWITTER_REPLY_THREAD_SPLIT_THRESHOLD,
                separator: '\n\n',
            })
        }

        const threadedReplies = chunkReplyUnitsWithFirstPrefix(bodyParagraphs, {
            firstPrefix: `${header}\n\n`,
            maxLength: TWITTER_REPLY_THREAD_SPLIT_THRESHOLD,
            separator: '\n\n',
        })

        return threadedReplies.length > 0 ? threadedReplies : [normalizedReply]
    })
}

export function buildTranscriptBlockGroups(
    groups: TwitterVideoTranscriptGroup[],
): TranscriptReplyBlockGroup[] {
    return groups.flatMap((group) => {
        const blocks = buildTranscriptBlocks({
            segments: group.segments,
            speakerIds: group.speakerIds,
        })
        if (!blocks.length) {
            return []
        }

        return [
            {
                videoIndex: group.videoIndex,
                blocks,
            },
        ]
    })
}

export function buildTranscriptRepliesFromBlockGroups(params: {
    blockGroups: TranscriptReplyBlockGroup[]
    footer: string
    transcriptHeader?: string
}): string[] {
    const hasMultipleVideos = params.blockGroups.length > 1
    const blocks = params.blockGroups.flatMap((group) => {
        const formattedBlocks = group.blocks.map(
            (block) =>
                `→ [${block.timestamp}]${block.speakerName ? ` ${block.speakerName}` : ''}\n${block.text}`,
        )

        if (!hasMultipleVideos) {
            return formattedBlocks
        }

        return [
            `Video ${group.videoIndex + 1}\n\n${formattedBlocks.join('\n\n')}`,
        ]
    })

    if (!blocks.length) {
        return []
    }

    const footer = normalizeFooterText(params.footer)
    const normalizedTranscriptHeader = params.transcriptHeader?.trim()
    const transcriptHeader =
        normalizedTranscriptHeader != null &&
        normalizedTranscriptHeader.length > 0
            ? normalizedTranscriptHeader
            : TRANSCRIPT_HEADER
    const replyBody = `${transcriptHeader}\n\n${blocks.join('\n\n')}`
    const reply = footer ? `${replyBody}\n\n${footer}` : replyBody

    if (reply.length > TWITTER_REPLY_CHARACTER_LIMIT) {
        return splitTranscriptRepliesForThread([reply])
    }

    return [reply]
}

export function buildTranscriptReplies(params: {
    groups: TwitterVideoTranscriptGroup[]
    footer: string
    transcriptHeader?: string
}): string[] {
    return buildTranscriptRepliesFromBlockGroups({
        blockGroups: buildTranscriptBlockGroups(params.groups),
        footer: params.footer,
        transcriptHeader: params.transcriptHeader,
    })
}
