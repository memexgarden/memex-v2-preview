import type {
    ExtractionClass,
    ExtractionUnit,
    NamedEntityBatchLimits,
    NamedEntityExtractionChunk,
    NamedEntityExtractionPlan,
} from '../types'

const SMALL_MAX_CHUNKS = 8
const SMALL_MAX_CHARS = 20_000
const MEDIUM_MAX_CHUNKS = 80
const MEDIUM_MAX_CHARS = 180_000
const DEFAULT_MAX_BATCH_CHARS = 3_000
const DEFAULT_MAX_BATCH_UNITS = 100
const HUGE_SELECTED_UNITS = 20
const PREFILTER_ALWAYS_KEEP_CHUNK_UNITS = 2
const LOW_VALUE_NAMED_ENTITY_SECTIONS = new Set([
    'bibliography',
    'citation',
    'citations',
    'contents',
    'external link',
    'external links',
    'external resources',
    'external websites',
    'further reading',
    'glossary',
    'navigation',
    'navbox',
    'notes',
    'other websites',
    'references',
    'related articles',
    'related pages',
    'see also',
    'source',
    'sources',
    'table of contents',
])

export function buildNamedEntityExtractionPlan(params: {
    batchLimits: NamedEntityBatchLimits
    contentRow: Record<string, unknown>
    chunks: NamedEntityExtractionChunk[]
}): NamedEntityExtractionPlan {
    const units = buildExtractionUnits({
        contentRow: params.contentRow,
        chunks: params.chunks,
    })
    const chunkUnits = units.filter((unit) => unit.unitId !== 'metadata')
    const totalChars = units.reduce((sum, unit) => sum + unit.text.length, 0)
    const extractionClass = classifyExtractionUnits({
        chunkCount: chunkUnits.length,
        totalChars,
    })
    const selectedUnits = selectUnitsForExtraction({
        units,
        extractionClass,
    })
    const selectedChars = selectedUnits.reduce(
        (sum, unit) => sum + unit.text.length,
        0,
    )

    return {
        units,
        selectedUnits,
        unitsById: new Map(units.map((unit) => [unit.unitId, unit])),
        batches: buildExtractionBatches({
            units: selectedUnits,
            limits: params.batchLimits,
        }),
        extractionClass,
        chunkCount: chunkUnits.length,
        totalChars,
        selectedChars,
        prefilterSkippedUnits: units.length - selectedUnits.length,
        prefilterSkipReasons: summarizePrefilterSkipReasons({
            units,
            selectedUnits,
            extractionClass,
        }),
    }
}

function classifyExtractionUnits(params: {
    chunkCount: number
    totalChars: number
}): ExtractionClass {
    if (
        params.chunkCount <= SMALL_MAX_CHUNKS &&
        params.totalChars <= SMALL_MAX_CHARS
    ) {
        return 'small'
    }

    if (
        params.chunkCount <= MEDIUM_MAX_CHUNKS &&
        params.totalChars <= MEDIUM_MAX_CHARS
    ) {
        return 'medium'
    }

    return 'huge'
}

export function buildExtractionUnits(params: {
    contentRow: Record<string, unknown>
    chunks: NamedEntityExtractionChunk[]
}): ExtractionUnit[] {
    const metadataText = buildMetadataText(params.contentRow)
    const units: ExtractionUnit[] = []
    if (metadataText.length > 0) {
        units.push({
            unitId: 'metadata',
            text: metadataText,
        })
    }

    for (const [index, chunk] of params.chunks.entries()) {
        const text = chunk.text.trim()
        if (text.length === 0) {
            continue
        }
        units.push({
            unitId: chunk.searchChunkId ?? `chunk-${index}`,
            text,
            searchChunkId: chunk.searchChunkId,
            selectorContentEntityId: chunk.sourceContentEntityId,
            metadata: chunk.metadata,
        })
    }

    return units
}

function buildMetadataText(contentRow: Record<string, unknown>): string {
    const keys = [
        'title',
        'name',
        'author_name',
        'author_handle',
        'channel_title',
        'subreddit_name',
        'url',
        'normalized_url',
        'source_title',
        'description',
        'summary',
    ]
    return keys
        .flatMap((key) => {
            const value = contentRow[key]
            if (typeof value !== 'string') {
                return []
            }
            const metadataValue = normalizeMetadataValueForExtraction({
                key,
                value,
            })
            return metadataValue.length > 0 ? [`${key}: ${metadataValue}`] : []
        })
        .join('\n')
}

function normalizeMetadataValueForExtraction(params: {
    key: string
    value: string
}): string {
    const value = params.value.trim()
    if (params.key !== 'title') {
        return value
    }

    return stripCommonSourceTitleSuffix(value)
}

export function stripCommonSourceTitleSuffix(title: string): string {
    return title
        .replace(
            /\s[-–—|]\s*(Wikipedia|YouTube|Reddit|Substack|Medium|GitHub|LinkedIn|Facebook|Instagram|TikTok|Twitter|X)$/i,
            '',
        )
        .trim()
}

function selectUnitsForExtraction(params: {
    units: ExtractionUnit[]
    extractionClass: ExtractionClass
}): ExtractionUnit[] {
    const prefilteredUnits = prefilterExtractionUnits(params.units)

    if (
        params.extractionClass === 'small' ||
        params.extractionClass === 'medium'
    ) {
        return prefilteredUnits
    }

    const metadataUnit = prefilteredUnits.find(
        (unit) => unit.unitId === 'metadata',
    )
    const chunkUnits = prefilteredUnits.filter(
        (unit) => unit.unitId !== 'metadata',
    )
    const scoredUnits = chunkUnits
        .map((unit, index) => ({
            unit,
            score: scoreHugeExtractionUnit(unit, index),
        }))
        .sort((left, right) => right.score - left.score)
        .slice(0, HUGE_SELECTED_UNITS)
        .map((item) => item.unit)

    return metadataUnit ? [metadataUnit, ...scoredUnits] : scoredUnits
}

function prefilterExtractionUnits(units: ExtractionUnit[]): ExtractionUnit[] {
    let chunkIndex = -1
    return units.filter((unit) => {
        if (unit.unitId === 'metadata') {
            return true
        }

        chunkIndex += 1
        return getPrefilterSkipReason({ unit, chunkIndex }) == null
    })
}

function summarizePrefilterSkipReasons(params: {
    units: ExtractionUnit[]
    selectedUnits: ExtractionUnit[]
    extractionClass: ExtractionClass
}): Record<string, number> {
    const selectedIds = new Set(params.selectedUnits.map((unit) => unit.unitId))
    let chunkIndex = -1
    const reasons: Record<string, number> = {}

    for (const unit of params.units) {
        if (unit.unitId === 'metadata') {
            continue
        }
        chunkIndex += 1
        if (selectedIds.has(unit.unitId)) {
            continue
        }
        const reason =
            getPrefilterSkipReason({ unit, chunkIndex }) ??
            (params.extractionClass === 'huge'
                ? 'huge_content_selection'
                : 'unknown')
        reasons[reason] = (reasons[reason] ?? 0) + 1
    }

    return reasons
}

function getPrefilterSkipReason(params: {
    unit: ExtractionUnit
    chunkIndex: number
}): string | null {
    const text = params.unit.text.trim()
    if (text.length === 0) {
        return 'empty'
    }
    if (isLowValueNamedEntitySection(text)) {
        return 'low_value_section'
    }
    if (params.chunkIndex < PREFILTER_ALWAYS_KEEP_CHUNK_UNITS) {
        return null
    }
    if (isLikelyRepeatedBoilerplate(text)) {
        return 'repeated_boilerplate'
    }
    if (isUrlListLikeText(text)) {
        return 'url_list'
    }
    if (isTableOrNavboxLikeText(text)) {
        return 'table_or_navbox'
    }
    if (isListDenseLowProseText(text)) {
        return 'list_dense'
    }
    if (isEntityDenseLowProseText(text)) {
        return 'entity_dense_list'
    }
    if (isSymbolHeavyJunk(text) && !hasCrossLanguageEntitySignal(text)) {
        return 'symbol_heavy'
    }
    if (text.length < 32 && !hasCrossLanguageEntitySignal(text)) {
        return 'too_short'
    }

    const script = detectDominantScript(text)
    if (script !== 'latin') {
        return null
    }
    if (!hasLatinEntitySignal(text)) {
        return 'latin_no_entity_signal'
    }

    return null
}

function isLowValueNamedEntitySection(text: string): boolean {
    const match = text.match(/^Section:\s*(.+)$/im)
    if (!match?.[1]) {
        return false
    }

    const sectionPath = match[1]
        .split('>')
        .map((part) => part.trim().toLowerCase())

    return sectionPath.some((section) =>
        LOW_VALUE_NAMED_ENTITY_SECTIONS.has(section),
    )
}

function detectDominantScript(
    text: string,
): 'latin' | 'cjk' | 'cyrillic' | 'arabic' | 'other' {
    const sample = text.slice(0, 4_000)
    const counts = {
        latin: countMatches(sample, /\p{Script=Latin}/gu),
        cjk:
            countMatches(sample, /\p{Script=Han}/gu) +
            countMatches(sample, /\p{Script=Hiragana}/gu) +
            countMatches(sample, /\p{Script=Katakana}/gu),
        cyrillic: countMatches(sample, /\p{Script=Cyrillic}/gu),
        arabic: countMatches(sample, /\p{Script=Arabic}/gu),
    }
    const entries = Object.entries(counts).sort(
        (left, right) => right[1] - left[1],
    )
    const [script, count] = entries[0]
    return count > 0 ? (script as keyof typeof counts) : 'other'
}

function countMatches(text: string, pattern: RegExp): number {
    return [...text.matchAll(pattern)].length
}

function hasCrossLanguageEntitySignal(text: string): boolean {
    return (
        /https?:\/\/|www\.|[a-z0-9.-]+\.[a-z]{2,}/i.test(text) ||
        /@[a-z0-9_]{2,}|#[\p{L}\p{N}_-]{2,}/iu.test(text) ||
        /\b\d{4}\b|\b\d+(?:\.\d+)+\b/.test(text) ||
        /\b[A-Z]{2,}\b/.test(text)
    )
}

function hasLatinEntitySignal(text: string): boolean {
    return (
        hasCrossLanguageEntitySignal(text) ||
        /\b(?:[A-Z][\p{L}\p{M}'’.-]{1,})(?:\s+(?:[A-Z][\p{L}\p{M}'’.-]{1,}|[IVX]{2,}))*/u.test(
            text,
        ) ||
        /\b(?:Inc|Corp|Corporation|Ltd|LLC|University|Foundation|Institute|Ministry|Commission|Committee|Studios|Entertainment|Labs)\b/.test(
            text,
        )
    )
}

function isUrlListLikeText(text: string): boolean {
    const urlMatches = text.match(/https?:\/\/|www\.|[a-z0-9.-]+\.[a-z]{2,}/gi)
    if (!urlMatches || urlMatches.length < 3) {
        return false
    }
    const urlChars = urlMatches.reduce((sum, value) => sum + value.length, 0)
    return urlChars / text.length > 0.35
}

function getBodyLines(text: string): string[] {
    return text
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .filter((line) => !/^(?:Title|Section):\s*/i.test(line))
}

function isTableOrNavboxLikeText(text: string): boolean {
    const lines = getBodyLines(text)
    if (lines.length < 4) {
        return false
    }

    const tableLikeLines = lines.filter(
        (line) =>
            line.includes('|') ||
            line.includes('\t') ||
            /(?:^|\s)[A-Z][\p{L}\p{M}'’.-]+(?:\s{2,}|\s+\|\s+)/u.test(line),
    )
    const separatorCount = countMatches(text.slice(0, 4_000), /[|\t]/g)

    return tableLikeLines.length / lines.length >= 0.35 && separatorCount >= 8
}

function isListDenseLowProseText(text: string): boolean {
    const lines = getBodyLines(text)
    if (lines.length < 8) {
        return false
    }

    const shortLines = lines.filter((line) => line.length <= 90)
    const sentenceLikeLines = lines.filter(isSentenceLikeLine)
    const listLikeLines = lines.filter(isListLikeLine)

    return (
        shortLines.length / lines.length >= 0.75 &&
        sentenceLikeLines.length / lines.length <= 0.25 &&
        listLikeLines.length / lines.length >= 0.45
    )
}

function isEntityDenseLowProseText(text: string): boolean {
    const bodyText = getBodyLines(text).join('\n')
    if (bodyText.length < 400) {
        return false
    }

    const candidateMatches =
        bodyText.match(
            /\b[A-Z][\p{L}\p{M}'’.-]{2,}(?:\s+[A-Z][\p{L}\p{M}'’.-]{2,}){0,3}\b/gu,
        ) ?? []
    const uniqueCandidatePhrases = new Set(candidateMatches)
    const candidateTokens =
        bodyText.match(/\b[A-Z][\p{L}\p{M}'’.-]{2,}\b/gu) ?? []
    const uniqueCandidateTokens = new Set(candidateTokens)
    const candidateCount = Math.max(
        uniqueCandidatePhrases.size,
        uniqueCandidateTokens.size,
    )
    if (candidateCount < 35) {
        return false
    }

    const sentenceCount = countMatches(bodyText, /[.!?](?:\s|$)/g)
    const wordCount = countMatches(bodyText, /\b[\p{L}\p{M}'’.-]+\b/gu)
    return (
        sentenceCount <= Math.max(3, candidateCount / 20) &&
        candidateCount / Math.max(wordCount, 1) >= 0.12
    )
}

function isSentenceLikeLine(line: string): boolean {
    return (
        line.length >= 60 &&
        /[.!?]["')\]]?$/.test(line) &&
        countMatches(line, /\b[\p{L}\p{M}'’.-]+\b/gu) >= 8
    )
}

function isListLikeLine(line: string): boolean {
    return (
        /^(?:[-*•]|\d+[.)])\s+/.test(line) ||
        /^[A-Z0-9][\p{L}\p{M}0-9'’().,& -]{1,90}$/u.test(line)
    )
}

function isSymbolHeavyJunk(text: string): boolean {
    const sample = text.slice(0, 4_000)
    const symbols = countMatches(sample, /[{}[\]();=<>|*_`~\\]/g)
    return symbols / Math.max(sample.length, 1) > 0.22
}

function isLikelyRepeatedBoilerplate(text: string): boolean {
    const lines = text
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
    if (lines.length < 6) {
        return false
    }
    const uniqueLines = new Set(lines)
    return uniqueLines.size / lines.length <= 0.35
}

function scoreHugeExtractionUnit(unit: ExtractionUnit, index: number): number {
    let score = index < 5 ? 20 - index : 0
    const text = unit.text
    if (/\b(title|summary|abstract|introduction|about)\b/i.test(text)) {
        score += 8
    }
    if (/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,4}\b/.test(text)) {
        score += 4
    }
    if (
        /\b(?:Inc|Corp|Corporation|Labs|University|Foundation|Bank|Ministry|Commission|Committee)\b/.test(
            text,
        )
    ) {
        score += 5
    }
    if (/@[A-Za-z0-9_]{2,}|#[A-Za-z0-9_]{2,}/.test(text)) {
        score += 3
    }
    return score
}

export function buildExtractionBatches(params: {
    units: ExtractionUnit[]
    limits: NamedEntityBatchLimits
}): ExtractionUnit[][] {
    const batches: ExtractionUnit[][] = []
    let currentBatch: ExtractionUnit[] = []
    let currentChars = 0
    const maxBatchChars = params.limits.maxBatchChars ?? DEFAULT_MAX_BATCH_CHARS
    const maxBatchUnits = params.limits.maxBatchUnits ?? DEFAULT_MAX_BATCH_UNITS

    for (const unit of params.units) {
        const promptChars = unit.text.length
        if (
            currentBatch.length > 0 &&
            (currentBatch.length >= maxBatchUnits ||
                currentChars + promptChars > maxBatchChars)
        ) {
            batches.push(currentBatch)
            currentBatch = []
            currentChars = 0
        }
        currentBatch.push(unit)
        currentChars += promptChars
    }

    if (currentBatch.length > 0) {
        batches.push(currentBatch)
    }

    return batches
}
