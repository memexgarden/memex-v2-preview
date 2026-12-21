import {
    createStoredReferenceToken,
    getPromptReferenceMatchNumber,
    PROMPT_REFERENCE_TOKEN_REGEX,
    replacePromptReferencesWithStoredTokens,
    STORED_REFERENCE_TOKEN_REGEX,
} from '../ai-chat/utils/reference-tokens'
import { getAiRuntimeSourceReferenceId } from './sources'
import type { AiRuntimeSourcePacket } from './sources'

import { AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION } from './types'

export { AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION } from './types'

export const AI_RUNTIME_CITATION_INSTRUCTION = [
    AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION,
    'Only supplied full-content sources and chunks or annotations returned by successful Memex full-content reads are citable. Search cards, discovery snippets, and lightweight results are not full-content sources.',
    'Each citable source has a numbered reference assigned in the current provider-runtime run. Cite it with exactly {{ref-N}}, replacing N with its assigned number from the current source context. References from earlier provider session turns do not belong to this run; never reuse them, invent a number, or alter a reference.',
    'Put the supporting reference immediately after each substantive source-grounded sentence and its punctuation, on the same line. A citation supports only the sentence immediately before it. Cite every substantive sentence in a paragraph, bullet, or numbered item independently.',
    "Source-identification statements, including a matched item's title, author, or content type, also require a supporting reference.",
    'When a sentence needs multiple sources, put their references together after it, for example {{ref-1}}{{ref-2}}, using the actual assigned numbers.',
    'Never emit real source IDs, {{content:<id>}}, provider-native citation markers, [[ref-N]], Markdown links, or a references list instead of {{ref-N}}.',
    'Put non-source safety caveats or next-step guidance on a separate line beginning exactly with "Note:"; do not cite that line.',
    'Do not make substantive claims about a matched item until its necessary full-content read succeeds. If required full content cannot be fetched, fail the task instead of answering from search results.',
    'These rules cover Memex sources. When the user explicitly asks for outside research, outside web pages you read are allowed but never citable with {{ref-N}}: name each one with a Markdown link to its URL instead, and keep them apart from Memex citations.',
].join('\n')

const SOURCE_REFERENCE_ID_PATTERN = /^ref-([1-9]\d*)$/
const PROMPT_REFERENCE_PREFIX = '{{ref-'
const MIN_SUBSTANTIVE_SENTENCE_WORDS = 3
const NON_TERMINAL_PERIOD_PLACEHOLDER = '\u0000'

export type AiRuntimeCitationRejectionReason =
    | 'empty_result'
    | 'invalid_structure'
    | 'direct_content_token'
    | 'malformed_marker'
    | 'truncated_marker'
    | 'unknown_source'
    | 'verbatim_source_id'
    | 'invalid_placement'
    | 'missing_citation'

export class AiRuntimeCitationValidationError extends Error {
    readonly code = 'invalid_result'

    constructor(
        readonly reason: AiRuntimeCitationRejectionReason,
        message: string,
    ) {
        super(message)
        this.name = 'AiRuntimeCitationValidationError'
    }
}

export interface AiRuntimeStableCitation {
    sourceId: string
    source: AiRuntimeSourcePacket
    canonicalToken: string
    markerIndex: number
}

export interface AiRuntimeCitationMarkerOccurrence {
    raw: string
    rawStart: number
    rawEnd: number
    canonicalStart: number
    canonicalEnd: number
    sourceIds: string[]
}

export interface AiRuntimeCitationCanonicalizationResult {
    text: string
    citations: AiRuntimeStableCitation[]
    markers: AiRuntimeCitationMarkerOccurrence[]
    /** Markers left out of the answer, and why; the answer itself stays. */
    droppedMarkers: AiRuntimeDroppedCitationMarker[]
}

/**
 * A citation marker that cannot stand in the answer: it names no registered
 * source, sits in a code block, or is malformed or cut off. Only the marker
 * is removed, so the answer never cites something it was not given.
 */
export interface AiRuntimeDroppedCitationMarker {
    raw: string
    rawStart: number
    reason: 'unknown_source' | 'inside_code' | 'malformed_marker'
}

export interface AiRuntimeCitationCanonicalizerOptions {
    requireCitation?: boolean
    requireSentenceLevelCitations?: boolean
    getSourceReferenceId?: (
        source: AiRuntimeSourcePacket,
        index: number,
    ) => string
}

export function canonicalizeAiRuntimeReferenceHandlesInValue<T>(
    value: T,
    sources: readonly AiRuntimeSourcePacket[],
): T {
    const transform = (candidate: unknown): unknown => {
        if (typeof candidate === 'string') {
            const canonical = replacePromptReferencesWithStoredTokens(
                candidate,
                {
                    getContentIdForRefNumber: (refNumber) => {
                        const source = sources[refNumber - 1]
                        return source?.contentEntityId ?? source?.id
                    },
                },
            )
            PROMPT_REFERENCE_TOKEN_REGEX.lastIndex = 0
            const hasUnresolvedReference =
                PROMPT_REFERENCE_TOKEN_REGEX.test(canonical)
            PROMPT_REFERENCE_TOKEN_REGEX.lastIndex = 0
            if (hasUnresolvedReference) {
                throw new AiRuntimeCitationValidationError(
                    'unknown_source',
                    'Provider returned an unregistered source handle',
                )
            }
            return canonical
        }
        if (Array.isArray(candidate)) {
            return candidate.map(transform)
        }
        if (
            candidate == null ||
            typeof candidate !== 'object' ||
            candidate instanceof Date
        ) {
            return candidate
        }
        return Object.fromEntries(
            Object.entries(candidate).map(([key, entry]) => [
                key,
                transform(entry),
            ]),
        )
    }

    return transform(value) as T
}

/**
 * Canonicalizes complete citation markers as they arrive while retaining the
 * full raw response for completion-time citation coverage validation.
 */
export class AiRuntimeCitationCanonicalizer {
    private pending = ''
    private rawText = ''
    private emittedCanonicalText = ''
    private sourcesById = new Map<string, AiRuntimeSourcePacket>()
    // A marker dropped once stays dropped, so text already streamed never
    // changes when a source registers later in the run.
    private droppedMarkerStarts = new Set<number>()

    constructor(
        sources: Iterable<AiRuntimeSourcePacket>,
        private readonly options: AiRuntimeCitationCanonicalizerOptions = {},
    ) {
        this.replaceSources(sources)
    }

    append(chunk: string): string {
        this.rawText += chunk
        this.pending += chunk

        const incompleteMarkerStart = getIncompleteCitationMarkerStart(
            this.pending,
        )
        const readyText = this.pending.slice(0, incompleteMarkerStart)
        if (!readyText) {
            return ''
        }

        const readyRawText = this.rawText.slice(
            0,
            this.rawText.length - this.pending.length + readyText.length,
        )
        const canonicalized = canonicalizeAiRuntimeCitations({
            text: readyRawText,
            sources: this.sourcesById.values(),
            getSourceReferenceId: this.options.getSourceReferenceId,
            droppedMarkerStarts: this.droppedMarkerStarts,
        })
        if (!canonicalized.text.startsWith(this.emittedCanonicalText)) {
            throw new AiRuntimeCitationValidationError(
                'invalid_structure',
                'Provider citation canonicalization changed previously emitted text',
            )
        }

        const delta = canonicalized.text.slice(this.emittedCanonicalText.length)
        this.emittedCanonicalText = canonicalized.text
        this.pending = this.pending.slice(readyText.length)
        return delta
    }

    replaceSources(sources: Iterable<AiRuntimeSourcePacket>): void {
        this.sourcesById = createSourcesByReferenceId(
            sources,
            this.options.getSourceReferenceId,
        )
    }

    finish(): AiRuntimeCitationCanonicalizationResult {
        const result = canonicalizeAiRuntimeCitations({
            text: this.rawText,
            sources: this.sourcesById.values(),
            ...this.options,
            droppedMarkerStarts: this.droppedMarkerStarts,
        })
        if (!result.text.startsWith(this.emittedCanonicalText)) {
            throw new AiRuntimeCitationValidationError(
                'invalid_structure',
                'Provider citation canonicalization changed previously emitted text',
            )
        }
        this.reset()
        return result
    }

    reset(): void {
        this.pending = ''
        this.rawText = ''
        this.emittedCanonicalText = ''
        this.droppedMarkerStarts = new Set()
    }
}

function getIncompleteCitationMarkerStart(value: string): number {
    const markerStart = Math.max(
        value.lastIndexOf('{{'),
        value.lastIndexOf('[['),
    )
    if (markerStart >= 0) {
        const tail = value.slice(markerStart)
        const possiblePrefix =
            PROMPT_REFERENCE_PREFIX.startsWith(tail) ||
            '[[ref-'.startsWith(tail)
        const referenceStarted = /^(?:\{\{|\[\[)\s*ref/i.test(tail)
        const stop = tail.startsWith('[[') ? ']]' : '}}'
        if ((possiblePrefix || referenceStarted) && !tail.includes(stop)) {
            return markerStart
        }
    }
    if (value.endsWith('{') || value.endsWith('[')) {
        return value.length - 1
    }
    return value.length
}

export function canonicalizeAiRuntimeCitations(params: {
    text: string
    sources: Iterable<AiRuntimeSourcePacket>
    requireCitation?: boolean
    requireSentenceLevelCitations?: boolean
    getSourceReferenceId?: (
        source: AiRuntimeSourcePacket,
        index: number,
    ) => string
    /** Raw starts of markers dropped earlier in the same answer; grows. */
    droppedMarkerStarts?: Set<number>
}): AiRuntimeCitationCanonicalizationResult {
    rejectUnsupportedCitationTokens(params.text)

    const sourcesById = createSourcesByReferenceId(
        params.sources,
        params.getSourceReferenceId,
    )

    const canonicalParts: string[] = []
    const citations: AiRuntimeStableCitation[] = []
    const markers: AiRuntimeCitationMarkerOccurrence[] = []
    const droppedMarkers: AiRuntimeDroppedCitationMarker[] = []
    let rawCursor = 0
    let canonicalLength = 0

    const pushPlainText = (end: number) => {
        const plainText = params.text.slice(rawCursor, end)
        rejectVerbatimSourceIds(plainText, sourcesById.values())
        canonicalParts.push(plainText)
        canonicalLength += plainText.length
    }
    const dropMarker = (
        markerStart: number,
        markerEnd: number,
        reason: AiRuntimeDroppedCitationMarker['reason'],
    ) => {
        pushPlainText(markerStart)
        params.droppedMarkerStarts?.add(markerStart)
        droppedMarkers.push({
            raw: params.text.slice(markerStart, markerEnd),
            rawStart: markerStart,
            reason,
        })
        rawCursor = markerEnd
    }

    for (const marker of getCitationMarkerCandidates(params.text)) {
        if (marker.start < rawCursor) continue
        if (marker.refNumber == null) {
            dropMarker(marker.start, marker.end, 'malformed_marker')
            continue
        }
        if (isInsideCodeFence(params.text, marker.start)) {
            dropMarker(marker.start, marker.end, 'inside_code')
            continue
        }
        const sourceId = getAiRuntimeSourceReferenceId(marker.refNumber - 1)
        const source = params.droppedMarkerStarts?.has(marker.start)
            ? undefined
            : sourcesById.get(sourceId)
        if (!source) {
            dropMarker(marker.start, marker.end, 'unknown_source')
            continue
        }

        pushPlainText(marker.start)
        const markerIndex = markers.length
        const citation: AiRuntimeStableCitation = {
            sourceId: source.id,
            source,
            canonicalToken: createStoredReferenceToken(
                source.contentEntityId ?? source.id,
            ),
            markerIndex,
        }
        const canonicalStart = canonicalLength
        canonicalParts.push(citation.canonicalToken)
        canonicalLength += citation.canonicalToken.length
        citations.push(citation)
        markers.push({
            raw: params.text.slice(marker.start, marker.end),
            rawStart: marker.start,
            rawEnd: marker.end,
            canonicalStart,
            canonicalEnd: canonicalLength,
            sourceIds: [sourceId],
        })
        rawCursor = marker.end
    }
    pushPlainText(params.text.length)

    if (params.requireCitation && citations.length === 0) {
        throw new AiRuntimeCitationValidationError(
            'missing_citation',
            'Provider used registered full-content sources but returned no citations',
        )
    }
    const text = canonicalParts.join('')
    if (params.requireSentenceLevelCitations) {
        validateSentenceLevelCitationCoverage({ text, markers })
    }

    return {
        text,
        citations,
        markers,
        droppedMarkers,
    }
}

function rejectUnsupportedCitationTokens(text: string): void {
    STORED_REFERENCE_TOKEN_REGEX.lastIndex = 0
    if (
        STORED_REFERENCE_TOKEN_REGEX.test(text) ||
        /\{\{\s*content\b/i.test(text)
    ) {
        STORED_REFERENCE_TOKEN_REGEX.lastIndex = 0
        throw new AiRuntimeCitationValidationError(
            'direct_content_token',
            'Provider returned a direct content token instead of a citation marker',
        )
    }
    STORED_REFERENCE_TOKEN_REGEX.lastIndex = 0
    if (/[\uE200\uE201\uE202]/.test(text)) {
        throw new AiRuntimeCitationValidationError(
            'malformed_marker',
            'Provider returned an unsupported citation format instead of {{ref-N}}',
        )
    }
}

function createSourcesByReferenceId(
    sources: Iterable<AiRuntimeSourcePacket>,
    getSourceReferenceId?: AiRuntimeCitationCanonicalizerOptions['getSourceReferenceId'],
): Map<string, AiRuntimeSourcePacket> {
    const sourcesById = new Map<string, AiRuntimeSourcePacket>()
    let index = 0
    for (const source of sources) {
        const sourceId =
            getSourceReferenceId?.(source, index) ??
            getAiRuntimeSourceReferenceId(index)
        const refNumber = Number(
            SOURCE_REFERENCE_ID_PATTERN.exec(sourceId)?.[1],
        )
        if (!Number.isSafeInteger(refNumber) || refNumber < 1) {
            throw new AiRuntimeCitationValidationError(
                'malformed_marker',
                'Registered citation source has an invalid numbered reference',
            )
        }
        const existing = sourcesById.get(sourceId)
        if (
            existing &&
            (existing.id !== source.id || existing.digest !== source.digest)
        ) {
            throw new AiRuntimeCitationValidationError(
                'unknown_source',
                `Registered citation source ${sourceId} has conflicting content`,
            )
        }
        sourcesById.set(sourceId, source)
        index += 1
    }
    return sourcesById
}

function isIncompletePromptReference(value: string): boolean {
    return (
        value.length >= 2 &&
        (PROMPT_REFERENCE_PREFIX.startsWith(value) ||
            /^\{\{ref-(?:[1-9]\d*)?\}?$/.test(value))
    )
}

/** Exclusive limit on the offset of a malformed marker's closing pair. */
const MAX_MALFORMED_MARKER_LENGTH = 24

/**
 * Finds numbered references in {{ref-N}} or [[ref-N]] form. The marker
 * accepts supported dash variants. It treats spaces inside the brackets
 * as malformed. Short malformed markers and recognized cut-off references
 * have no number.
 */
function getCitationMarkerCandidates(
    text: string,
): { start: number; end: number; refNumber: number | null }[] {
    const candidates: {
        start: number
        end: number
        refNumber: number | null
    }[] = []
    const tokenPattern = new RegExp(PROMPT_REFERENCE_TOKEN_REGEX.source, 'y')
    for (const start of text.matchAll(/(?:\{\{|\[\[)\s*ref/gi)) {
        tokenPattern.lastIndex = start.index
        const match = tokenPattern.exec(text)
        const refNumber = match
            ? getPromptReferenceMatchNumber(match)
            : undefined
        if (
            match &&
            refNumber != null &&
            Number.isSafeInteger(refNumber) &&
            refNumber >= 1
        ) {
            candidates.push({
                start: start.index,
                end: start.index + match[0].length,
                refNumber,
            })
            continue
        }
        const remainder = text.slice(start.index)
        if (isIncompletePromptReference(remainder)) {
            candidates.push({
                start: start.index,
                end: text.length,
                refNumber: null,
            })
            continue
        }
        const stop = remainder.startsWith('[[') ? ']]' : '}}'
        const stopIndex = remainder.indexOf(stop)
        if (stopIndex >= 0 && stopIndex < MAX_MALFORMED_MARKER_LENGTH) {
            candidates.push({
                start: start.index,
                end: start.index + stopIndex + stop.length,
                refNumber: null,
            })
        }
    }
    return candidates
}

function rejectVerbatimSourceIds(
    text: string,
    sources: Iterable<AiRuntimeSourcePacket>,
): void {
    for (const source of sources) {
        const ids = [source.id, source.contentEntityId].filter(
            (id): id is string => Boolean(id && id.length >= 8),
        )
        if (ids.some((id) => text.includes(id))) {
            throw new AiRuntimeCitationValidationError(
                'verbatim_source_id',
                'Provider printed a registered source ID outside a citation marker',
            )
        }
    }
}

function isInsideCodeFence(text: string, markerStart: number): boolean {
    const fenceCount = text.slice(0, markerStart).match(/```/g)?.length ?? 0
    return fenceCount % 2 !== 0
}

function validateSentenceLevelCitationCoverage({
    text,
    markers,
}: {
    text: string
    markers: AiRuntimeCitationMarkerOccurrence[]
}): void {
    const coverageParts: string[] = []
    let cursor = 0
    for (const { canonicalStart, canonicalEnd } of markers) {
        coverageParts.push(text.slice(cursor, canonicalStart), ' §CITATION§')
        cursor = canonicalEnd
    }
    coverageParts.push(text.slice(cursor))

    const outsideCodeFences = coverageParts
        .join('')
        .split(/(```[\s\S]*?```)/g)
        .filter((_part, index) => index % 2 === 0)
        .join('\n')

    for (const rawLine of outsideCodeFences.split('\n')) {
        const line = rawLine.trim()
        if (
            !line ||
            /^#{1,6}\s/.test(line) ||
            /^[-*_]{3,}$/.test(line) ||
            /^\|?\s*:?-{3,}/.test(line)
        ) {
            continue
        }
        const prose = line.replace(/^\s*(?:[-*+] |\d+[.)] |>\s*)/, '')
        const sentenceSafeProse = maskNonTerminalPeriods(prose)
        if (/^(?:Note):\s/i.test(prose)) {
            continue
        }
        const parts =
            sentenceSafeProse.match(
                /[^.!?]+[.!?]+(?:["')\]]+)?(?:\s*§CITATION§)*/g,
            ) ?? []
        const consumed = parts.join('').length
        const candidates = [...parts, sentenceSafeProse.slice(consumed)]

        for (const candidate of candidates) {
            const words = candidate
                .replace(/§CITATION§/g, '')
                .match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)
            if ((words?.length ?? 0) < MIN_SUBSTANTIVE_SENTENCE_WORDS) {
                continue
            }
            if (!candidate.includes('§CITATION§')) {
                throw new AiRuntimeCitationValidationError(
                    'missing_citation',
                    'Provider returned substantive source-grounded prose without a sentence-level citation',
                )
            }
        }
    }
}

function maskNonTerminalPeriods(prose: string): string {
    return prose
        .replace(/(\p{N})\.(?=\p{N})/gu, `$1${NON_TERMINAL_PERIOD_PLACEHOLDER}`)
        .replace(
            /(^|[^\p{L}])((?:\p{L}\.){2,})/gu,
            (_match, prefix: string, abbreviation: string) =>
                prefix +
                abbreviation.replaceAll('.', NON_TERMINAL_PERIOD_PLACEHOLDER),
        )
        .replace(
            /(^|[^\p{L}])(\p{Lu})\.(?=\s+\p{Lu})/gu,
            `$1$2${NON_TERMINAL_PERIOD_PLACEHOLDER}`,
        )
        .replace(
            /\b(Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|Mt)\.(?=\s+\p{L})/giu,
            `$1${NON_TERMINAL_PERIOD_PLACEHOLDER}`,
        )
}
