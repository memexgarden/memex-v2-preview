import type { BuildChapterRepliesResult, ChapterReplyInput } from './types'
import { mapWithConcurrency } from './twitter-bot-map-with-concurrency'
import type {
    StructuredVideoChapter,
    StructuredVideoChapters,
} from '@app/common/features/page-interactions/types'
import {
    normalizeStructuredVideoChapter,
    normalizeStructuredVideoChapters,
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

const CHAPTER_MODEL = 'qwen/qwen3.5-flash-02-23'
const CHAPTER_REPLY_CHARACTER_LIMIT = 20_000
const CHAPTER_EXTRACTION_MIN_DURATION_SECONDS = 8 * 60
const CHAPTER_EXTRACTION_MAX_DURATION_SECONDS = 12 * 60
const CHAPTER_EXTRACTION_OVERLAP_SECONDS = 90
const CHAPTER_PROMPT_BLOCK_MIN_DURATION_SECONDS = 25
const CHAPTER_PROMPT_BLOCK_MAX_DURATION_SECONDS = 40
const CHAPTER_EXTRACTION_CONCURRENCY = 30
const SECONDS_PER_HOUR = 60 * 60
const CHAPTER_CANDIDATE_PAYLOAD_MAX_CHARACTERS = 90_000

type ChapterPromptWindow = {
    videoIndex: number
    coreStart: number
    coreEnd: number
    analysisStart: number
    analysisEnd: number
    text: string
}

type StructuredVideoChapterCandidate = StructuredVideoChapter & {
    boundary_reason: string
}

function normalizeWhitespace(value: string): string {
    return value.replace(/\s+/g, ' ').trim()
}

function normalizeLanguage(language: string | null | undefined): string {
    const normalized = language?.trim().toLowerCase().replace(/_/g, '-') ?? ''
    return normalized || 'en'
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
        .filter((segment) => segment.text.length > 0)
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
    end: number
}): string {
    return clusterTranscript({
        transcript: params.segments,
        minDuration: CHAPTER_PROMPT_BLOCK_MIN_DURATION_SECONDS,
        maxDuration: CHAPTER_PROMPT_BLOCK_MAX_DURATION_SECONDS,
        startTime: params.start,
        endTime: params.end,
    })
        .map(
            (segment) =>
                `[${Math.max(0, Math.floor(segment.offset))}] ${normalizeWhitespace(
                    segment.text,
                )}`,
        )
        .join('\n')
}

function buildChapterAnalysisWindows(
    groups: TwitterVideoTranscriptGroup[],
): ChapterPromptWindow[] {
    return groups.flatMap((group) => {
        const segments = normalizeTranscriptSegmentsForClustering(
            group.segments,
        )
        if (!segments.length) {
            return []
        }

        const coreWindows = clusterTranscript({
            transcript: segments,
            minDuration: CHAPTER_EXTRACTION_MIN_DURATION_SECONDS,
            maxDuration: CHAPTER_EXTRACTION_MAX_DURATION_SECONDS,
        })

        return coreWindows
            .map((window, index) => {
                const coreStart = Math.max(0, Math.floor(window.offset))
                const coreEnd = Math.max(
                    coreStart,
                    Math.floor(window.offset + window.duration),
                )
                const analysisStart =
                    index === 0
                        ? coreStart
                        : Math.max(
                              0,
                              coreStart - CHAPTER_EXTRACTION_OVERLAP_SECONDS,
                          )
                const analysisEnd =
                    index === coreWindows.length - 1
                        ? coreEnd
                        : coreEnd + CHAPTER_EXTRACTION_OVERLAP_SECONDS
                const text = buildPromptTextForRange({
                    segments,
                    start: analysisStart,
                    end: analysisEnd,
                })

                return {
                    videoIndex: group.videoIndex,
                    coreStart,
                    coreEnd,
                    analysisStart,
                    analysisEnd,
                    text,
                }
            })
            .filter((window) => window.text.trim().length > 0)
    })
}

function formatChapterAnalysisWindow(window: ChapterPromptWindow): string {
    return [
        `Video ${window.videoIndex + 1}`,
        `Core interval: ${window.coreStart}-${window.coreEnd}`,
        `Analysis interval with overlap: ${window.analysisStart}-${window.analysisEnd}`,
        window.text,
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

function normalizeChapterCandidate(
    value: unknown,
): StructuredVideoChapterCandidate | null {
    const chapter = normalizeStructuredVideoChapter(value)
    if (
        !chapter ||
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value)
    ) {
        return null
    }

    const boundaryReason = (value as { boundary_reason?: unknown })
        .boundary_reason
    return {
        ...chapter,
        boundary_reason:
            typeof boundaryReason === 'string'
                ? normalizeWhitespace(boundaryReason)
                : '',
    }
}

function parseChapterCandidateDocument(
    content: string,
): StructuredVideoChapterCandidate[] | null {
    const parsed = parseJsonPayload(content)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null
    }

    const candidates = (parsed as { candidates?: unknown }).candidates
    if (!Array.isArray(candidates)) {
        return null
    }

    return candidates
        .map(normalizeChapterCandidate)
        .filter(
            (candidate): candidate is StructuredVideoChapterCandidate =>
                candidate != null,
        )
}

function parseStructuredChaptersDocument(params: {
    content: string
    outputLanguage: string
    sourceLanguage: string
}): StructuredVideoChapters | null {
    const parsed = parseJsonPayload(params.content)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null
    }

    return normalizeStructuredVideoChapters(
        {
            version: 1,
            generated_at: Date.now(),
            language: params.outputLanguage,
            source_language: params.sourceLanguage,
            ...(parsed as Record<string, unknown>),
        },
        params.outputLanguage,
        params.sourceLanguage,
    )
}

async function extractChapterCandidates(params: {
    groups: TwitterVideoTranscriptGroup[]
    openRouter: OpenRouterServiceInterface
    sourceTweetContext: string
    outputLanguage: string
    billingContext: OpenRouterBillingContext
}): Promise<StructuredVideoChapterCandidate[]> {
    const windows = buildChapterAnalysisWindows(params.groups)
    if (!windows.length) {
        return []
    }

    const candidateBatches = await mapWithConcurrency(
        windows,
        CHAPTER_EXTRACTION_CONCURRENCY,
        async (window, windowIndex) => {
            const response = await params.openRouter.chat({
                model: createOpenRouterChatModelConfig(CHAPTER_MODEL),
                messages: [
                    {
                        role: 'system',
                        content: `Extract local chapter candidates from a tweet video transcript window.

Return ONLY a valid JSON document with exactly this top-level key:
- "candidates": array

Each candidate must have exactly these keys:
- "start": number, transcript second where the chapter should begin
- "end": number or null, approximate transcript second where the chapter ends
- "title": specific chapter title
- "summary": one short sentence summarizing the chapter
- "sources": array of transcript seconds grounding the chapter
- "boundary_reason": short explanation of why this is a topic boundary

Rules:
- Generate titles and summaries directly in ${params.outputLanguage}.
- This window contains a core interval plus overlap for boundary context.
- Prefer chapter starts inside the core interval, but include overlap starts when they are clearly the right boundary.
- Target useful video navigation, not exhaustive transcript chunking.
- Extract real topic shifts, story beats, examples, decisions, demos, and actionable sections.
- Avoid generic titles like "Introduction", "Discussion", or "Conclusion" unless they are genuinely specific.
- Every candidate must include at least one source second.
- Do not invent facts not supported by the transcript.`,
                    },
                    {
                        role: 'user',
                        content: [
                            params.sourceTweetContext,
                            `Chapter analysis window ${windowIndex + 1} of ${windows.length}:`,
                            formatChapterAnalysisWindow(window),
                        ].join('\n\n'),
                    },
                ],
                billingContext: params.billingContext,
            })

            const candidates = parseChapterCandidateDocument(
                response.content.trim(),
            )
            if (!candidates) {
                throw new Error('Failed to parse chapter candidates')
            }
            return candidates
        },
    )

    return candidateBatches.flat()
}

async function consolidateChapters(params: {
    candidates: StructuredVideoChapterCandidate[]
    openRouter: OpenRouterServiceInterface
    sourceTweetContext: string
    outputLanguage: string
    sourceLanguage: string
    consolidationScope?: string
    billingContext: OpenRouterBillingContext
}): Promise<StructuredVideoChapters> {
    if (!params.candidates.length) {
        throw new Error('No chapter candidates extracted')
    }

    const response = await params.openRouter.chat({
        model: createOpenRouterChatModelConfig(CHAPTER_MODEL),
        messages: [
            {
                role: 'system',
                content: `Consolidate local video chapter candidates into one final persisted chapter timeline.

Return ONLY a valid JSON document with exactly these keys:
- "version": 1
- "generated_at": number
- "language": string
- "source_language": string
- "chapters": array

Each chapter must have exactly these keys:
- "start": number
- "end": number or null
- "title": string
- "summary": string
- "sources": array of transcript seconds

Rules:
- Generate titles and summaries directly in ${params.outputLanguage}.
- Target detailed navigation: roughly one chapter every 3-6 minutes when the transcript supports it.
- Merge duplicate candidates from overlap when starts are within 90 seconds and topics or titles are similar.
- Snap merged starts to the earliest credible transcript timestamp.
- Merge chapters shorter than 2 minutes unless the topic shift is strong.
- Avoid chapters longer than 8-10 minutes when clear subtopic changes exist.
- Titles must be specific, non-generic, and useful for navigation.
- Summaries must be max one sentence.
- Final chapters must be sorted, unique, and non-overlapping.
- Do not render markdown.`,
            },
            {
                role: 'user',
                content: [
                    params.sourceTweetContext,
                    params.consolidationScope
                        ? `Consolidation scope: ${params.consolidationScope}`
                        : null,
                    'Local chapter candidates:',
                    JSON.stringify(params.candidates),
                ]
                    .filter((part): part is string => typeof part === 'string')
                    .join('\n\n'),
            },
        ],
        billingContext: params.billingContext,
    })

    const chapters = parseStructuredChaptersDocument({
        content: response.content.trim(),
        outputLanguage: params.outputLanguage,
        sourceLanguage: params.sourceLanguage,
    })
    if (!chapters) {
        throw new Error('Failed to parse structured video chapters')
    }

    return chapters
}

function getChapterCandidatePayloadLength(
    candidates: StructuredVideoChapterCandidate[],
): number {
    return JSON.stringify(candidates).length
}

function groupChapterCandidatesByHour(
    candidates: StructuredVideoChapterCandidate[],
): StructuredVideoChapterCandidate[][] {
    const candidatesByHour = new Map<
        number,
        StructuredVideoChapterCandidate[]
    >()

    for (const candidate of candidates) {
        const hour = Math.floor(Math.max(0, candidate.start) / SECONDS_PER_HOUR)
        const existingCandidates = candidatesByHour.get(hour)
        if (existingCandidates) {
            existingCandidates.push(candidate)
        } else {
            candidatesByHour.set(hour, [candidate])
        }
    }

    return [...candidatesByHour.entries()]
        .sort(([firstHour], [secondHour]) => firstHour - secondHour)
        .map(([, hourCandidates]) =>
            hourCandidates.sort((first, second) => first.start - second.start),
        )
}

async function reduceOversizedChapterCandidatePayload(params: {
    candidates: StructuredVideoChapterCandidate[]
    openRouter: OpenRouterServiceInterface
    sourceTweetContext: string
    outputLanguage: string
    sourceLanguage: string
    billingContext: OpenRouterBillingContext
}): Promise<StructuredVideoChapterCandidate[]> {
    if (
        params.candidates.length <= 1 ||
        getChapterCandidatePayloadLength(params.candidates) <=
            CHAPTER_CANDIDATE_PAYLOAD_MAX_CHARACTERS
    ) {
        return params.candidates
    }

    const candidateGroups = groupChapterCandidatesByHour(params.candidates)
    const reducedGroups = await mapWithConcurrency(
        candidateGroups,
        CHAPTER_EXTRACTION_CONCURRENCY,
        async (candidates) => {
            if (
                candidates.length <= 1 ||
                getChapterCandidatePayloadLength(candidates) <=
                    CHAPTER_CANDIDATE_PAYLOAD_MAX_CHARACTERS
            ) {
                return candidates
            }

            const startHour = Math.floor(
                Math.max(0, candidates[0]?.start ?? 0) / SECONDS_PER_HOUR,
            )
            const chapters = await consolidateChapters({
                ...params,
                candidates,
                consolidationScope: `Intermediate per-hour consolidation for transcript hour ${
                    startHour + 1
                }. Keep only chapter candidates needed for the final global timeline.`,
            })

            return chapters.chapters.map(
                (chapter): StructuredVideoChapterCandidate => ({
                    ...chapter,
                    boundary_reason:
                        'Intermediate per-hour consolidation result',
                }),
            )
        },
    )

    return reducedGroups
        .flat()
        .sort((first, second) => first.start - second.start)
}

async function generateStructuredVideoChapters(params: {
    groups: TwitterVideoTranscriptGroup[]
    openRouter: OpenRouterServiceInterface
    sourceTweetContext: string
    outputLanguage: string
    sourceLanguage: string
    billingContext: OpenRouterBillingContext
}): Promise<StructuredVideoChapters> {
    let lastError: unknown

    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            const candidates = await extractChapterCandidates(params)
            const reducedCandidates =
                await reduceOversizedChapterCandidatePayload({
                    ...params,
                    candidates,
                })
            return await consolidateChapters({
                ...params,
                candidates: reducedCandidates,
            })
        } catch (error) {
            lastError = error
        }
    }

    throw lastError instanceof Error
        ? lastError
        : new Error('Failed to generate structured video chapters')
}

function renderStructuredVideoChapters(
    chapters: StructuredVideoChapters,
): string {
    return chapters.chapters
        .map(
            (chapter) =>
                `[${formatTimestamp(chapter.start)}] ${chapter.title}\n${chapter.summary}`,
        )
        .join('\n\n')
        .trim()
}

function splitChapterReplyForThread(reply: string): string[] {
    if (reply.length <= CHAPTER_REPLY_CHARACTER_LIMIT) {
        return [reply]
    }

    return chunkReplyUnits([reply], {
        maxLength: CHAPTER_REPLY_CHARACTER_LIMIT,
        separator: '\n\n',
    })
}

function buildRenderedChapterReplies(params: {
    renderedChapters: string
    footer: string
    maxLength: number
    chapterHeader: string
}): string[] {
    const reply = `${params.chapterHeader}\n\n${params.renderedChapters}`
    const withFooter = appendFooterToLastReply(
        [reply],
        params.footer,
        params.maxLength,
    )

    return withFooter.flatMap(splitChapterReplyForThread)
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

async function buildChapterReplies(
    params: ChapterReplyInput & { openRouter: OpenRouterServiceInterface },
): Promise<BuildChapterRepliesResult> {
    const maxLength = params.maxLength ?? Number.MAX_SAFE_INTEGER
    const sourceLanguage = normalizeLanguage(params.groups[0]?.language)
    const outputLanguage = normalizeWhitespace(
        params.outputLanguage ?? 'English',
    )
    const sourceTweetContext = buildSourceTweetContext({
        groups: params.groups,
        sourceTweetAuthorName: params.sourceTweetAuthorName,
        sourceTweetText: params.sourceTweetText,
    })

    let chapterData = params.existingChapterData
        ? normalizeStructuredVideoChapters(
              params.existingChapterData,
              outputLanguage,
              sourceLanguage,
          )
        : null
    let generatedChapterData = false

    if (!chapterData) {
        chapterData = await generateStructuredVideoChapters({
            groups: params.groups,
            openRouter: params.openRouter,
            sourceTweetContext,
            outputLanguage,
            sourceLanguage,
            billingContext: params.billingContext,
        })
        generatedChapterData = true
    }

    return {
        replies: buildRenderedChapterReplies({
            renderedChapters: renderStructuredVideoChapters(chapterData),
            footer: params.footer,
            maxLength,
            chapterHeader: params.chapterHeader,
        }),
        chapterData,
        generatedChapterData,
    }
}

export class TwitterBotChapterReplyLogic {
    constructor(private readonly openRouter: OpenRouterServiceInterface) {}

    execute(params: ChapterReplyInput): Promise<BuildChapterRepliesResult> {
        return buildChapterReplies({ ...params, openRouter: this.openRouter })
    }
}
