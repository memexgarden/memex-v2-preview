import { backendLogger } from '../../../runtime/core/backend-logger'
import { mapWithConcurrency } from './twitter-bot-map-with-concurrency'
import type {
    StructuredVideoSummary,
    StructuredVideoSummaryPoint,
} from '@app/common/features/page-interactions/types'
import {
    normalizeStructuredVideoSummary,
    normalizeStructuredVideoSummaryPoint,
} from '@app/common/features/page-interactions/utils/video-summary-data'
import type { TwitterVideoTranscriptGroup } from '@app/common/features/twitter/utils/video-transcripts'
import type { TranscriptSegment } from '@app/common/features/youtube/types'
import { clusterTranscript } from '@app/common/features/youtube/utils/cluster-transcript'
import { jsonrepair } from 'jsonrepair'
import { createOpenRouterChatModelConfig } from '~/utils/open-router-model-config'
import type {
    OpenRouterBillingContext,
    OpenRouterServiceInterface,
} from '~/features/open-router/types'
import {
    appendFooterToLastReply,
    chunkReplyUnits,
} from '../utils/build-transcript-replies'
import type {
    BuildSummaryRepliesResult,
    SummaryReplyInput,
    TranslateRepliesInput,
} from './types'

const DEFAULT_MAX_REPLY_LENGTH = Number.MAX_SAFE_INTEGER
const SUMMARY_REPLY_CHARACTER_LIMIT = 20_000
export const SUMMARY_MODEL_QWEN_3_5_FLASH = 'qwen/qwen3.5-flash-02-23'
export const SUMMARY_MODEL_GPT_5_4_NANO = 'openai/gpt-5.4-nano'
const SUMMARY_MODEL = SUMMARY_MODEL_QWEN_3_5_FLASH
const SUMMARY_HEADER =
    'Summary by Memex, the bookmarking tool for humans and agents:'
const SUMMARY_PARSE_FAILURE_TEXT = "I couldn't format that summary right now."
const SUMMARY_EXTRACTION_BLOCK_MIN_DURATION_SECONDS = 105
const SUMMARY_EXTRACTION_BLOCK_MAX_DURATION_SECONDS = 120
const SUMMARY_EXTRACTION_CONCURRENCY = 30
const SUMMARY_DISPLAY_TIMESTAMP_MIN_GAP_SECONDS = 120
const SUMMARY_CONSOLIDATION_EVIDENCE_FRAGMENT_LIMIT = 1
const SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT = 12
const SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT = 8
const SUMMARY_FALLBACK_SUPPORTING_CONTEXT_LIMIT = 6
const LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MIN_DURATION_SECONDS = 25
const LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MAX_DURATION_SECONDS = 40

type SummaryKeyPoint = {
    text: string
    sources: number[]
}

type SummaryDocument = {
    summary: string
    keyPoints: SummaryKeyPoint[]
}

type TranscriptPromptWindow = {
    videoIndex: number
    offset: number
    end?: number
    chapterTitle?: string
    text: string
}

type SourceTweetChapterMarker = {
    start: number
    title: string
}

type StructuredVideoSummaryCandidate = StructuredVideoSummaryPoint & {
    interestingness_reason: string
}

type LogTiming = (message: string, details: Record<string, unknown>) => void

function normalizeWhitespace(value: string): string {
    return value.replace(/\s+/g, ' ').trim()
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

function normalizeLanguage(language: string | null | undefined): string {
    const normalized = language?.trim().toLowerCase().replace(/_/g, '-') ?? ''
    return normalized || 'en'
}

function normalizeTranscriptSegmentsForClustering(
    segments: TwitterVideoTranscriptGroup['segments'],
): TranscriptSegment[] {
    const sortedSegments = segments
        .map((segment) => ({
            ...segment,
            text: normalizeWhitespace(segment.text),
            offset: Number(segment.offset ?? segment.start) || 0,
            start: Number(segment.start ?? segment.offset) || 0,
            duration: Number(segment.duration) || 0,
        }))
        .sort((first, second) => first.offset - second.offset)

    return sortedSegments.map((segment, index) => {
        const nextSegment = sortedSegments[index + 1]
        const wallClockDuration =
            nextSegment && nextSegment.offset > segment.offset
                ? nextSegment.offset - segment.offset
                : segment.duration

        return {
            ...segment,
            duration: Math.max(0, wallClockDuration),
        }
    })
}

function buildPromptTextForRange(params: {
    segments: TranscriptSegment[]
    start: number
    end?: number
}): string {
    const rangeSegments = params.segments.filter((segment) => {
        const offset = Number(segment.offset ?? segment.start) || 0
        return (
            offset >= params.start &&
            (params.end == null || offset < params.end)
        )
    })

    return clusterTranscript({
        transcript: rangeSegments,
        minDuration: LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MIN_DURATION_SECONDS,
        maxDuration: LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MAX_DURATION_SECONDS,
    })
        .map(
            (segment) =>
                `[${Math.max(0, Math.floor(segment.offset))}] ${normalizeWhitespace(
                    segment.text,
                )}`,
        )
        .join('\n')
}

function buildTranscriptWindows(
    groups: TwitterVideoTranscriptGroup[],
    options: {
        minDuration: number
        maxDuration: number
    },
): TranscriptPromptWindow[] {
    return groups.flatMap((group) =>
        clusterTranscript({
            transcript: normalizeTranscriptSegmentsForClustering(
                group.segments,
            ),
            minDuration: options.minDuration,
            maxDuration: options.maxDuration,
        }).map((segment) => ({
            videoIndex: group.videoIndex,
            offset: Math.max(0, Math.floor(segment.offset)),
            text: normalizeWhitespace(segment.text),
        })),
    )
}

function parseChapterTimestamp(value: string): number {
    const parts = value.split(':').map((part) => Number.parseInt(part, 10))
    if (
        parts.length < 2 ||
        parts.length > 3 ||
        parts.some((part) => !Number.isFinite(part) || part < 0)
    ) {
        return -1
    }

    const [first, second, third] = parts
    if (parts.length === 2) {
        if (second == null || second > 59) {
            return -1
        }

        return first * 60 + second
    }

    if (second == null || third == null || second > 59 || third > 59) {
        return -1
    }

    return first * 3600 + second * 60 + third
}

function parseSourceTweetChapterMarkers(
    sourceTweetText: string | null | undefined,
): SourceTweetChapterMarker[] {
    const lines = (sourceTweetText ?? '').split(/\r?\n/)
    const markers = lines
        .map((line): SourceTweetChapterMarker | null => {
            const match = line.match(
                /^\s*(?:[-*•]\s*)?((?:\d{1,2}:)?\d{1,2}:\d{2})\s+(.+?)\s*$/,
            )
            if (!match?.[1] || !match[2]) {
                return null
            }

            const start = parseChapterTimestamp(match[1])
            const title = normalizeWhitespace(match[2])
            if (start < 0 || !title) {
                return null
            }

            return {
                start,
                title,
            }
        })
        .filter((marker): marker is SourceTweetChapterMarker => marker != null)
        .sort((first, second) => first.start - second.start)

    return markers.filter(
        (marker, index) =>
            index === 0 || marker.start > (markers[index - 1]?.start ?? -1),
    )
}

function buildChapterGuidedTranscriptWindows(params: {
    groups: TwitterVideoTranscriptGroup[]
    sourceTweetText?: string | null
}): TranscriptPromptWindow[] {
    if (params.groups.length !== 1) {
        return []
    }

    const markers = parseSourceTweetChapterMarkers(params.sourceTweetText)
    if (markers.length < 2) {
        return []
    }

    const group = params.groups[0]
    if (!group) {
        return []
    }

    const segments = normalizeTranscriptSegmentsForClustering(group.segments)
    if (!segments.length) {
        return []
    }

    return markers
        .map((marker, index): TranscriptPromptWindow | null => {
            const nextMarker = markers[index + 1]
            const text = buildPromptTextForRange({
                segments,
                start: marker.start,
                end: nextMarker?.start,
            }).trim()
            if (!text) {
                return null
            }

            return {
                videoIndex: group.videoIndex,
                offset: marker.start,
                end: nextMarker?.start,
                chapterTitle: marker.title,
                text,
            }
        })
        .filter((window): window is TranscriptPromptWindow => window != null)
}

function formatTranscriptWindows(windows: TranscriptPromptWindow[]): string {
    let previousVideoIndex: number | null = null
    const lines: string[] = []

    for (const window of windows) {
        if (previousVideoIndex !== window.videoIndex) {
            if (lines.length > 0) {
                lines.push('')
            }
            lines.push(`Video ${window.videoIndex + 1}`)
            previousVideoIndex = window.videoIndex
        }

        if (window.chapterTitle) {
            lines.push(
                `Topic guide: ${window.chapterTitle} (${formatTimestamp(
                    window.offset,
                )}${
                    window.end != null ? `-${formatTimestamp(window.end)}` : ''
                })`,
            )
        }

        if (window.chapterTitle) {
            lines.push(window.text)
        } else {
            lines.push(`[${window.offset}] ${window.text}`)
        }
    }

    return lines.join('\n')
}

function buildLegacyTranscriptPrompt(
    groups: TwitterVideoTranscriptGroup[],
): string {
    return formatTranscriptWindows(
        buildTranscriptWindows(groups, {
            minDuration: LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MIN_DURATION_SECONDS,
            maxDuration: LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MAX_DURATION_SECONDS,
        }),
    )
}

function buildSourceTweetContext(params: {
    groups: TwitterVideoTranscriptGroup[]
    sourceTweetAuthorName?: string | null
    sourceTweetText?: string | null
}): string {
    const sourceTweetAuthorName = normalizeWhitespace(
        params.sourceTweetAuthorName ?? '',
    )
    const sourceTweetText = normalizeWhitespace(params.sourceTweetText ?? '')
    const mediaDescription =
        params.groups.length === 1
            ? '1 attached video'
            : `${params.groups.length} attached videos`

    return [
        `Replied-to tweet display name: ${sourceTweetAuthorName || 'Unknown'}`,
        `Replied-to tweet content: ${
            sourceTweetText || '[No tweet text available]'
        }`,
        `Attached media: ${mediaDescription}`,
    ].join('\n')
}

function extractJsonObject(content: string): string | null {
    const start = content.indexOf('{')
    const end = content.lastIndexOf('}')

    if (start === -1 || end === -1 || end <= start) {
        return null
    }

    return content.slice(start, end + 1)
}

function stripMarkdownJsonCodeFence(content: string): string {
    const trimmedContent = content.trim()
    const fencedJsonMatch = trimmedContent.match(
        /```(?:json)?\s*([\s\S]*?)\s*```/i,
    )

    if (!fencedJsonMatch?.[1]) {
        return trimmedContent
    }

    return fencedJsonMatch[1].trim()
}

function parseJsonPayload(content: string): unknown | null {
    const normalizedContent = stripMarkdownJsonCodeFence(content)
    const jsonObject = extractJsonObject(normalizedContent)
    if (!jsonObject) {
        return null
    }

    try {
        return JSON.parse(jsonObject)
    } catch {
        try {
            return JSON.parse(jsonrepair(jsonObject))
        } catch {
            return null
        }
    }
}

function parseSummaryKeyPointsFromLooseJson(
    jsonObject: string,
): SummaryKeyPoint[] {
    const keyPointsKeyIndex = jsonObject.indexOf('"keyPoints"')
    if (keyPointsKeyIndex === -1) {
        return []
    }

    const arrayStart = jsonObject.indexOf('[', keyPointsKeyIndex)
    if (arrayStart === -1) {
        return []
    }

    let depth = 0
    let arrayEnd = -1
    for (let index = arrayStart; index < jsonObject.length; index += 1) {
        const character = jsonObject[index]
        if (character === '[') {
            depth += 1
        } else if (character === ']') {
            depth -= 1
            if (depth === 0) {
                arrayEnd = index
                break
            }
        }
    }

    if (arrayEnd === -1) {
        return []
    }

    const keyPointsArray = jsonObject.slice(arrayStart + 1, arrayEnd)
    const entryMatches = keyPointsArray.match(/\{[\s\S]*?\}/g) ?? []

    return entryMatches
        .map((entry) => {
            const textMatch = entry.match(/"text"\s*:\s*"((?:\\.|[^"\\])*)"/s)
            const sourcesMatch = entry.match(/"sources"\s*:\s*\[([\s\S]*?)\]/)

            const text = textMatch
                ? normalizeWhitespace(JSON.parse(`"${textMatch[1]}"`))
                : ''
            const sources: number[] = sourcesMatch
                ? sourcesMatch[1]
                      .split(',')
                      .map((value) => Number.parseInt(value.trim(), 10))
                      .filter((value) => Number.isFinite(value))
                      .map((value) => Math.max(0, Math.floor(value)))
                : []

            if (!text) {
                return null
            }

            return {
                text,
                sources: Array.from(new Set(sources)).sort((a, b) => a - b),
            } satisfies SummaryKeyPoint
        })
        .filter((entry): entry is SummaryKeyPoint => entry != null)
}

function parseSummaryDocumentFromLooseJson(
    jsonObject: string,
): SummaryDocument | null {
    const summaryMatch = jsonObject.match(
        /"summary"\s*:\s*([\s\S]*?)(?=,?\s*"keyPoints"\s*:)/,
    )
    if (!summaryMatch) {
        return null
    }

    const rawSummary = summaryMatch[1].trim()
    let summary = ''

    if (rawSummary.startsWith('"') && rawSummary.endsWith('"')) {
        try {
            summary = normalizeWhitespace(JSON.parse(rawSummary))
        } catch {
            summary = normalizeWhitespace(rawSummary.slice(1, -1))
        }
    } else {
        summary = normalizeWhitespace(rawSummary.replace(/,$/, ''))
    }

    if (!summary) {
        return null
    }

    return {
        summary,
        keyPoints: parseSummaryKeyPointsFromLooseJson(jsonObject),
    }
}

function parseSummaryDocument(content: string): SummaryDocument | null {
    const normalizedContent = stripMarkdownJsonCodeFence(content)
    const jsonObject = extractJsonObject(normalizedContent)
    if (!jsonObject) {
        return null
    }

    try {
        return parseSummaryDocumentFromJson(jsonObject)
    } catch {
        try {
            const repairedJsonObject = jsonrepair(jsonObject)
            return parseSummaryDocumentFromJson(repairedJsonObject)
        } catch {
            return parseSummaryDocumentFromLooseJson(jsonObject)
        }
    }
}

function parseSummaryDocumentFromJson(
    jsonObject: string,
): SummaryDocument | null {
    const parsed = JSON.parse(jsonObject) as {
        summary?: unknown
        keyPoints?: unknown
    }
    const summary = normalizeWhitespace(
        typeof parsed.summary === 'string' ? parsed.summary : '',
    )
    const keyPoints = Array.isArray(parsed.keyPoints)
        ? parsed.keyPoints
              .map((entry) => {
                  if (!entry || typeof entry !== 'object') {
                      return null
                  }

                  const text = normalizeWhitespace(
                      typeof (entry as { text?: unknown }).text === 'string'
                          ? (entry as { text: string }).text
                          : '',
                  )
                  const sources = Array.isArray(
                      (entry as { sources?: unknown }).sources,
                  )
                      ? (entry as { sources: unknown[] }).sources
                            .filter(
                                (value): value is number =>
                                    typeof value === 'number' &&
                                    Number.isFinite(value),
                            )
                            .map((value) => Math.max(0, Math.floor(value)))
                      : []

                  if (!text) {
                      return null
                  }

                  return {
                      text,
                      sources: Array.from(new Set(sources)).sort(
                          (a, b) => a - b,
                      ),
                  } satisfies SummaryKeyPoint
              })
              .filter((entry): entry is SummaryKeyPoint => entry != null)
        : []

    if (!summary) {
        return null
    }

    return {
        summary,
        keyPoints,
    }
}

function normalizeStructuredCandidate(
    value: unknown,
): StructuredVideoSummaryCandidate | null {
    const point = normalizeStructuredVideoSummaryPoint(value)
    if (!point || !value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const reason = (value as { interestingness_reason?: unknown })
        .interestingness_reason
    return {
        ...point,
        interestingness_reason:
            typeof reason === 'string' ? normalizeWhitespace(reason) : '',
    }
}

function parseCandidateDocument(
    content: string,
): StructuredVideoSummaryCandidate[] | null {
    const parsed = parseJsonPayload(content)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null
    }

    const candidates = (parsed as { candidates?: unknown }).candidates
    if (!Array.isArray(candidates)) {
        return null
    }

    return candidates
        .map(normalizeStructuredCandidate)
        .filter(
            (candidate): candidate is StructuredVideoSummaryCandidate =>
                candidate != null,
        )
}

function parseStructuredSummaryDocument(params: {
    content: string
    sourceLanguage: string
}): StructuredVideoSummary | null {
    const parsed = parseJsonPayload(params.content)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null
    }

    const record = parsed as Record<string, unknown>
    return normalizeStructuredVideoSummary(
        {
            version: 1,
            generated_at: Date.now(),
            source_language: params.sourceLanguage,
            ...record,
        },
        params.sourceLanguage,
    )
}

async function extractStructuredSummaryCandidates(params: {
    logTiming: LogTiming
    groups: TwitterVideoTranscriptGroup[]
    openRouter: OpenRouterServiceInterface
    billingContext: OpenRouterBillingContext
    sourceTweetContext: string
    sourceTweetText?: string | null
    sourceLanguage: string
}): Promise<StructuredVideoSummaryCandidate[]> {
    const chapterGuidedWindows = buildChapterGuidedTranscriptWindows({
        groups: params.groups,
        sourceTweetText: params.sourceTweetText,
    })
    const windows =
        chapterGuidedWindows.length > 0
            ? chapterGuidedWindows
            : buildTranscriptWindows(params.groups, {
                  minDuration: SUMMARY_EXTRACTION_BLOCK_MIN_DURATION_SECONDS,
                  maxDuration: SUMMARY_EXTRACTION_BLOCK_MAX_DURATION_SECONDS,
              })
    if (!windows.length) {
        return []
    }

    params.logTiming('starting structured summary candidate extraction', {
        windowCount: windows.length,
        concurrency: SUMMARY_EXTRACTION_CONCURRENCY,
        sourceLanguage: params.sourceLanguage,
    })
    const extractionStartedAt = Date.now()
    const candidateBatches = await mapWithConcurrency(
        windows,
        SUMMARY_EXTRACTION_CONCURRENCY,
        async (window, windowIndex) => {
            const windowStartedAt = Date.now()
            const transcriptWindowPrompt = formatTranscriptWindows([window])
            params.logTiming('starting structured summary candidate window', {
                windowIndex: windowIndex + 1,
                windowCount: windows.length,
                promptCharacters: transcriptWindowPrompt.length,
            })
            const response = await params.openRouter.chat({
                model: createOpenRouterChatModelConfig(SUMMARY_MODEL),
                reasoning: false,
                messages: [
                    {
                        role: 'system',
                        content: `Extract candidate ideas from a tweet video transcript for a high-signal Twitter reply summary.

Return ONLY a valid JSON document with exactly this top-level key:
- "candidates": array

Each candidate must have exactly these keys:
- "text": synthesized point, not a transcript quote
- "signal_tags": array using only "spicy", "novel", "hidden_knowledge", "insider", "backstory", "gossip", "practical", "metric", "example", "announcement", "context"
- "sources": array of transcript seconds supporting the point
- "evidence_fragments": array of short quote snippets, each with "text" and "sources"
- "interestingness_reason": short explanation of why this point matters

Rules:
- Extract every transcript-supported substantive candidate: spicy claims, novel ideas, hidden knowledge, insider takes, interesting backstories or gossip, practical tactics, concrete examples, metrics, decisions, announcements, caveats, tradeoffs, and useful context.
- If the transcript window includes a Topic guide, use that guide as the local topic boundary and keep candidates focused on that topic.
- Err on the side of inclusion for distinct substantive points. Do not filter out useful ideas just because they are less dramatic than the strongest points.
- Prefer non-obvious or useful substance over generic recap, but keep concrete recap points when they explain what happened or make the takeaway understandable.
- Exclude sponsorships, ad reads, affiliate offers, discount codes, and sponsor product information.
- Every candidate must include at least one source second.
- Every evidence fragment must include at least one source second.
- Evidence fragments should be short quote snippets, not long transcript copies.
- Do not invent facts not supported by the transcript.
- Keep the output in ${params.sourceLanguage}.`,
                    },
                    {
                        role: 'user',
                        content: [
                            params.sourceTweetContext,
                            `Transcript window ${windowIndex + 1} of ${windows.length}:`,
                            transcriptWindowPrompt,
                        ].join('\n\n'),
                    },
                ],
                billingContext: params.billingContext,
            })

            const candidates = parseCandidateDocument(response.content.trim())
            if (!candidates) {
                throw new Error('Failed to parse structured summary candidates')
            }
            params.logTiming('completed structured summary candidate window', {
                windowIndex: windowIndex + 1,
                windowCount: windows.length,
                elapsedMs: Date.now() - windowStartedAt,
                candidateCount: candidates.length,
            })
            return candidates
        },
    )

    const candidates = candidateBatches.flat()
    params.logTiming('completed structured summary candidate extraction', {
        elapsedMs: Date.now() - extractionStartedAt,
        windowCount: windows.length,
        candidateCount: candidates.length,
    })

    return candidates
}

async function consolidateStructuredSummary(params: {
    logTiming: LogTiming
    candidates: StructuredVideoSummaryCandidate[]
    openRouter: OpenRouterServiceInterface
    billingContext: OpenRouterBillingContext
    sourceTweetContext: string
    sourceLanguage: string
}): Promise<StructuredVideoSummary> {
    if (!params.candidates.length) {
        throw new Error('No structured summary candidates extracted')
    }

    const startedAt = Date.now()
    params.logTiming('starting structured summary consolidation', {
        candidateCount: params.candidates.length,
        payloadCharacters: serializeCandidatesForConsolidation(
            params.candidates,
        ).length,
        sourceLanguage: params.sourceLanguage,
    })
    const response = await params.openRouter.chat({
        model: createOpenRouterChatModelConfig(SUMMARY_MODEL),
        reasoning: false,
        messages: [
            {
                role: 'system',
                content: `Consolidate extracted video transcript ideas into persisted structured summary data.

Return ONLY a valid JSON document with exactly these keys:
- "version": 1
- "generated_at": number
- "source_language": string
- "overview": string
- "interesting_points": array
- "practical_takeaways": array
- "supporting_context": array

Each point must have exactly these keys:
- "text": synthesized point
- "signal_tags": array using only "spicy", "novel", "hidden_knowledge", "insider", "backstory", "gossip", "practical", "metric", "example", "announcement", "context"
- "sources": array of transcript seconds
- "evidence_fragments": array of short quote snippets, each with "text" and "sources"

Rules:
- The overview must be a real 3-6 sentence prose summary when the content supports it.
- Rank for salience: non-obvious, sharp, insider, juicy backstory or gossip, concrete, memorable, and practically useful points first.
- Chronology is secondary.
- Preserve more distinct substance rather than over-compressing. Merge only true duplicates and remove only generic filler that adds no searchable or reader-useful information.
- Keep at most ${SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT} interesting_points and ${SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT} practical_takeaways.
- Put useful framing, caveats, tradeoffs, background, and lower-salience but still substantive facts in supporting_context instead of dropping them.
- Keep at most ${SUMMARY_CONSOLIDATION_EVIDENCE_FRAGMENT_LIMIT} evidence fragment per point.
- interesting_points must contain spicy, novel, hidden_knowledge, insider, backstory, or gossip points when present.
- practical_takeaways must contain concrete advice, steps, tools, examples, decisions, implementation guidance, or reusable lessons. Include more practical_takeaways when the transcript supports them; do not leave this sparse just because some takeaways also have interesting signals.
- supporting_context should contain only useful framing that helps interpret the main points or preserves important transcript-supported detail that would otherwise be lost.
- If a point is both interesting and practical, it may appear in practical_takeaways when its actionable lesson is useful; do not exclude it only because it also qualifies as interesting.
- Exclude sponsorships, ad reads, affiliate offers, discount codes, and sponsor product information.
- Every point must include at least one source second and at least one timestamped evidence fragment.
- Do not render markdown.
- Keep the output in ${params.sourceLanguage}.`,
            },
            {
                role: 'user',
                content: [
                    params.sourceTweetContext,
                    'Extracted candidates:',
                    serializeCandidatesForConsolidation(params.candidates),
                ].join('\n\n'),
            },
        ],
        billingContext: params.billingContext,
    })

    const summary = parseStructuredSummaryDocument({
        content: response.content.trim(),
        sourceLanguage: params.sourceLanguage,
    })
    if (!summary) {
        throw new Error('Failed to parse structured video summary')
    }

    params.logTiming('completed structured summary consolidation', {
        elapsedMs: Date.now() - startedAt,
        candidateCount: params.candidates.length,
    })

    return summary
}

function getCandidateSortTimestamp(
    candidate: StructuredVideoSummaryCandidate,
): number {
    return candidate.sources[0] ?? Number.MAX_SAFE_INTEGER
}

function isTimeoutError(error: unknown): boolean {
    return (
        error instanceof Error &&
        error.message.toLowerCase().includes('timed out')
    )
}

function serializeCandidatesForConsolidation(
    candidates: StructuredVideoSummaryCandidate[],
): string {
    return JSON.stringify(
        candidates.map((candidate) => ({
            text: candidate.text,
            signal_tags: candidate.signal_tags,
            sources: candidate.sources,
            evidence_fragments: candidate.evidence_fragments.slice(
                0,
                SUMMARY_CONSOLIDATION_EVIDENCE_FRAGMENT_LIMIT,
            ),
        })),
    )
}

function getCandidateFallbackScore(
    candidate: StructuredVideoSummaryCandidate,
): number {
    const signalScore = candidate.signal_tags.reduce((score, tag) => {
        switch (tag) {
            case 'spicy':
            case 'novel':
            case 'hidden_knowledge':
            case 'insider':
            case 'backstory':
            case 'gossip':
                return score + 4
            case 'practical':
            case 'metric':
            case 'example':
            case 'announcement':
                return score + 3
            case 'context':
                return score + 1
            default:
                return score
        }
    }, 0)

    return (
        signalScore +
        Math.min(candidate.evidence_fragments.length, 3) +
        Math.min(candidate.sources.length, 3)
    )
}

function selectFallbackSummaryCandidates(
    candidates: StructuredVideoSummaryCandidate[],
    limit = SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT +
        SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT,
): StructuredVideoSummaryCandidate[] {
    return [...candidates]
        .sort((first, second) => {
            const scoreDifference =
                getCandidateFallbackScore(second) -
                getCandidateFallbackScore(first)
            if (scoreDifference !== 0) {
                return scoreDifference
            }

            return (
                getCandidateSortTimestamp(first) -
                getCandidateSortTimestamp(second)
            )
        })
        .slice(0, limit)
        .sort(
            (first, second) =>
                getCandidateSortTimestamp(first) -
                getCandidateSortTimestamp(second),
        )
}

function hasInterestingSignal(
    candidate: StructuredVideoSummaryCandidate,
): boolean {
    return candidate.signal_tags.some((tag) =>
        [
            'spicy',
            'novel',
            'hidden_knowledge',
            'insider',
            'backstory',
            'gossip',
        ].includes(tag),
    )
}

function hasPracticalSignal(
    candidate: StructuredVideoSummaryCandidate,
): boolean {
    return candidate.signal_tags.includes('practical')
}

function stripTrailingSentencePunctuation(value: string): string {
    return value.replace(/[.!?]+$/g, '').trim()
}

function buildDeterministicStructuredSummaryOverview(
    candidates: StructuredVideoSummaryCandidate[],
): string {
    const topCandidates = selectFallbackSummaryCandidates(candidates, 3)
    const pointTexts = topCandidates
        .map((candidate) => stripTrailingSentencePunctuation(candidate.text))
        .filter((text) => text.length > 0)

    if (!pointTexts.length) {
        return 'The video surfaces several high-signal ideas grounded in the transcript. The most important points are organized below with timestamps so the source moments are easy to inspect.'
    }

    return [
        'The video surfaces several high-signal ideas from the transcript.',
        `The strongest themes are: ${pointTexts.join('; ')}.`,
        'The most important points are organized below with timestamps so the source moments are easy to inspect.',
    ].join(' ')
}

function buildDeterministicStructuredSummary(params: {
    candidates: StructuredVideoSummaryCandidate[]
    sourceLanguage: string
}): StructuredVideoSummary {
    const rankedCandidates = selectFallbackSummaryCandidates(
        params.candidates,
        SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT +
            SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT,
    )
    const interestingPoints = rankedCandidates
        .filter(hasInterestingSignal)
        .slice(0, SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT)
    const practicalTakeaways = rankedCandidates
        .filter(hasPracticalSignal)
        .slice(0, SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT)
    const supportingContext = rankedCandidates
        .filter(
            (candidate) =>
                !interestingPoints.includes(candidate) &&
                !practicalTakeaways.includes(candidate),
        )
        .slice(0, SUMMARY_FALLBACK_SUPPORTING_CONTEXT_LIMIT)

    return {
        version: 1,
        generated_at: Date.now(),
        source_language: params.sourceLanguage,
        overview: buildDeterministicStructuredSummaryOverview(rankedCandidates),
        interesting_points:
            interestingPoints.length > 0
                ? interestingPoints
                : rankedCandidates.slice(
                      0,
                      SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT,
                  ),
        practical_takeaways: practicalTakeaways,
        supporting_context: supportingContext,
    }
}

async function generateStructuredVideoSummary(params: {
    logTiming: LogTiming
    groups: TwitterVideoTranscriptGroup[]
    openRouter: OpenRouterServiceInterface
    billingContext: OpenRouterBillingContext
    sourceTweetContext: string
    sourceTweetText?: string | null
    sourceLanguage: string
}): Promise<StructuredVideoSummary> {
    const startedAt = Date.now()
    params.logTiming('starting structured video summary generation', {
        groupCount: params.groups.length,
        segmentCount: params.groups.reduce(
            (count, group) => count + group.segments.length,
            0,
        ),
        sourceLanguage: params.sourceLanguage,
    })
    const candidates = await extractStructuredSummaryCandidates(params)
    let lastError: unknown

    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            const summary = await consolidateStructuredSummary({
                ...params,
                candidates,
            })
            params.logTiming('completed structured video summary generation', {
                elapsedMs: Date.now() - startedAt,
                candidateCount: candidates.length,
            })
            return summary
        } catch (error) {
            lastError = error
            backendLogger.warn(
                'Structured video summary consolidation failed',
                {
                    attempt: attempt + 1,
                    candidateCount: candidates.length,
                    payloadCharacters:
                        serializeCandidatesForConsolidation(candidates).length,
                    error,
                },
            )

            if (isTimeoutError(error)) {
                break
            }
        }
    }

    backendLogger.warn(
        'Falling back to deterministic structured video summary after consolidation failures',
        {
            candidateCount: candidates.length,
            payloadCharacters:
                serializeCandidatesForConsolidation(candidates).length,
            error: lastError,
        },
    )

    return buildDeterministicStructuredSummary({
        candidates,
        sourceLanguage: params.sourceLanguage,
    })
}

function renderTimestampSuffix(sources: number[]): string {
    const compactedSources: number[] = []

    for (const source of Array.from(new Set(sources)).sort(
        (first, second) => first - second,
    )) {
        const lastDisplayedSource = compactedSources.at(-1)
        if (
            lastDisplayedSource == null ||
            source - lastDisplayedSource >=
                SUMMARY_DISPLAY_TIMESTAMP_MIN_GAP_SECONDS
        ) {
            compactedSources.push(source)
        }
    }

    return compactedSources
        .map((seconds) => `[${formatTimestamp(seconds)}]`)
        .join(' ')
}

function renderSummaryPoint(point: StructuredVideoSummaryPoint): string {
    const timestampSuffix = renderTimestampSuffix(point.sources)
    return timestampSuffix
        ? `→ ${point.text} ${timestampSuffix}`
        : `→ ${point.text}`
}

function renderSummaryPointSection(params: {
    title: string
    points: StructuredVideoSummaryPoint[]
}): string[] {
    if (!params.points.length) {
        return []
    }

    return [
        '',
        params.title,
        '',
        ...params.points.flatMap((point, index) => [
            renderSummaryPoint(point),
            ...(index < params.points.length - 1 ? [''] : []),
        ]),
    ]
}

function renderStructuredSummaryDocument(
    document: StructuredVideoSummary,
): string {
    return [
        document.overview,
        ...renderSummaryPointSection({
            title: '💥 Interesting Ideas',
            points: document.interesting_points,
        }),
        ...renderSummaryPointSection({
            title: '🛠 Practical Takeaways',
            points: document.practical_takeaways,
        }),
        ...renderSummaryPointSection({
            title: '🧩 More Context',
            points: document.supporting_context,
        }),
    ]
        .join('\n')
        .trim()
}

function renderLegacySummaryDocument(document: SummaryDocument): string {
    const lines: string[] = [document.summary]

    if (document.keyPoints.length > 0) {
        lines.push('', '💬 Key Takeaways', '')

        for (const [index, keyPoint] of document.keyPoints.entries()) {
            lines.push(
                `→ ${keyPoint.text} ${renderTimestampSuffix(
                    keyPoint.sources,
                )}`.trim(),
            )

            if (index < document.keyPoints.length - 1) {
                lines.push('')
            }
        }
    }

    return lines.join('\n').trim()
}

function splitSummaryReplyForThread(reply: string): string[] {
    if (reply.length <= SUMMARY_REPLY_CHARACTER_LIMIT) {
        return [reply]
    }

    return chunkReplyUnits([reply], {
        maxLength: SUMMARY_REPLY_CHARACTER_LIMIT,
        separator: '\n\n',
    })
}

function buildRenderedReplies(params: {
    renderedSummary: string
    footer: string
    maxLength: number
    summaryHeader: string
}): string[] {
    const reply = `${params.summaryHeader}\n\n${params.renderedSummary}`
    const withFooter = appendFooterToLastReply(
        [reply],
        params.footer,
        params.maxLength,
    )

    return withFooter.flatMap(splitSummaryReplyForThread)
}

async function buildLegacySummaryReplies(params: {
    translateReplies: SummaryReplyDeps['translateReplies']
    groups: TwitterVideoTranscriptGroup[]
    openRouter: OpenRouterServiceInterface
    billingContext: OpenRouterBillingContext
    footer: string
    maxLength: number
    summaryHeader: string
    sourceTweetContext: string
    outputLanguage: string
    sourceLanguage: string
}): Promise<string[]> {
    const summaryHeaderInstruction = `Do not repeat the heading ${JSON.stringify(
        params.summaryHeader,
    )}; it will be added separately.`
    const summaryMessages = [
        {
            role: 'system' as const,
            content: `Summarize a tweet and its attached media into a concise reply-ready summary based on the provided tweet context and transcript.

Return ONLY a valid JSON document.
- ${summaryHeaderInstruction}
- Return exactly these top-level keys:
  - "summary": string
  - "keyPoints": array
- Each entry in "keyPoints" must be an object with exactly these keys:
  - "text": string
  - "sources": array of numbers representing transcript seconds
- Every key point must include at least one source second in "sources".
- Preserve the chronological flow and include the key takeaways.
- Prefer concrete details, examples, steps, claims, decisions, timelines, tools, and outcomes over generic statements.
- Exclude sponsorships, ad reads, affiliate offers, discount codes, and sponsor product information.
- Do not include markdown, code fences, comments, or prose outside the JSON document.
- Keep the output in ${params.sourceLanguage}.`,
        },
        {
            role: 'user' as const,
            content: [
                params.sourceTweetContext,
                'Transcript:',
                buildLegacyTranscriptPrompt(params.groups),
            ].join('\n\n'),
        },
    ]

    let summaryText = (
        await params.openRouter.chat({
            model: createOpenRouterChatModelConfig(SUMMARY_MODEL),
            reasoning: false,
            messages: summaryMessages,
            billingContext: params.billingContext,
        })
    ).content.trim()
    if (!parseSummaryDocument(summaryText)) {
        summaryText = (
            await params.openRouter.chat({
                model: createOpenRouterChatModelConfig(SUMMARY_MODEL),
                reasoning: false,
                messages: summaryMessages,
                billingContext: params.billingContext,
            })
        ).content.trim()
    }

    const parsedSummaryDocument = parseSummaryDocument(summaryText)
    const renderedSummary = parsedSummaryDocument
        ? renderLegacySummaryDocument(parsedSummaryDocument)
        : SUMMARY_PARSE_FAILURE_TEXT
    const replies = buildRenderedReplies({
        renderedSummary,
        footer: params.footer,
        maxLength: params.maxLength,
        summaryHeader: params.summaryHeader,
    })

    return params.translateReplies({
        replies,
        outputLanguage: params.outputLanguage,
        sourceLanguage: params.sourceLanguage,
        billingContext: params.billingContext,
    })
}

type SummaryReplyDeps = {
    openRouter: OpenRouterServiceInterface
    logTiming: LogTiming
    translateReplies(input: TranslateRepliesInput): Promise<string[]>
}

async function buildSummaryReplies(
    params: SummaryReplyInput & SummaryReplyDeps,
): Promise<BuildSummaryRepliesResult> {
    const maxLength = params.maxLength ?? DEFAULT_MAX_REPLY_LENGTH
    const trimmedSummaryHeader = params.summaryHeader?.trim()
    const summaryHeader =
        trimmedSummaryHeader != null && trimmedSummaryHeader.length > 0
            ? trimmedSummaryHeader
            : SUMMARY_HEADER
    const sourceLanguage = normalizeLanguage(params.groups[0]?.language)
    const outputLanguage = normalizeWhitespace(
        params.outputLanguage ?? 'English',
    )
    const sourceTweetContext = buildSourceTweetContext({
        groups: params.groups,
        sourceTweetAuthorName: params.sourceTweetAuthorName,
        sourceTweetText: params.sourceTweetText,
    })

    let summaryData = params.existingSummaryData
        ? normalizeStructuredVideoSummary(
              params.existingSummaryData,
              sourceLanguage,
          )
        : null
    let generatedSummaryData = false

    if (!summaryData) {
        try {
            summaryData = await generateStructuredVideoSummary({
                logTiming: params.logTiming,
                groups: params.groups,
                openRouter: params.openRouter,
                sourceTweetContext,
                sourceTweetText: params.sourceTweetText,
                sourceLanguage,
                billingContext: params.billingContext,
            })
            generatedSummaryData = true
        } catch {
            const replies = await buildLegacySummaryReplies({
                translateReplies: params.translateReplies,
                groups: params.groups,
                openRouter: params.openRouter,
                footer: params.footer,
                maxLength,
                summaryHeader,
                sourceTweetContext,
                outputLanguage,
                sourceLanguage,
                billingContext: params.billingContext,
            })

            return {
                replies,
                generatedSummaryData: false,
            }
        }
    }

    const replies = buildRenderedReplies({
        renderedSummary: renderStructuredSummaryDocument(summaryData),
        footer: params.footer,
        maxLength,
        summaryHeader,
    })
    const translatedReplies = await params.translateReplies({
        replies,
        outputLanguage,
        sourceLanguage: summaryData.source_language,
        billingContext: params.billingContext,
    })

    return {
        replies: translatedReplies,
        summaryData,
        generatedSummaryData,
    }
}

export class TwitterBotSummaryReplyLogic {
    constructor(
        private readonly deps: Omit<SummaryReplyDeps, 'logTiming'> & {
            logTiming: boolean
        },
    ) {}

    execute(params: SummaryReplyInput): Promise<BuildSummaryRepliesResult> {
        return buildSummaryReplies({
            ...params,
            ...this.deps,
            logTiming: (message, details) => {
                if (this.deps.logTiming) {
                    backendLogger.debug('[twitter-bot-summary-timing]', {
                        step: message,
                        ...details,
                    })
                }
            },
        })
    }
}
