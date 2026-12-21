export type ParentChildGroupingMode = 'disabled' | 'shadow' | 'enabled'

export const PARENT_CHILD_GROUPING_VERSION =
    'exact-evidence-shingle-v1' as const

export interface ParentChildGroupingDiagnostic {
    mode: ParentChildGroupingMode
    version: typeof PARENT_CHILD_GROUPING_VERSION
    evidenceBearingResultCount: number
    annotationEvidenceResultCount: number
    linkedPairCount: number
    evidenceComparedPairCount: number
    candidatePairCount: number
    pairs: Array<{
        annotationResultId: string
        parentResultId: string
        keptResultId: string
        suppressedResultId?: string
    }>
}

interface GroupableResult {
    id: string
    type: string
    contentId?: string
    parentContentIds?: string[]
}

interface GroupableChunkMatch {
    resultId: string
    contentEntityId: string
    sourceContentEntityId: string
}

interface GroupableResultScore {
    resultId: string
}

const EXACT_EVIDENCE_SHINGLE_SIZE = 12

export function parseParentChildGroupingMode(
    value: string | undefined,
): ParentChildGroupingMode {
    const normalized = value?.trim().toLowerCase()
    return normalized === 'disabled' || normalized === 'shadow'
        ? normalized
        : 'enabled'
}

const normalizeEvidenceTokens = (text: string): string[] =>
    text
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean)

const buildEvidenceShingles = (text: string): Set<string> => {
    const tokens = normalizeEvidenceTokens(text)
    const shingles = new Set<string>()
    for (
        let index = 0;
        index + EXACT_EVIDENCE_SHINGLE_SIZE <= tokens.length;
        index += 1
    ) {
        shingles.add(
            tokens.slice(index, index + EXACT_EVIDENCE_SHINGLE_SIZE).join(' '),
        )
    }
    return shingles
}

const hasExactEvidenceOverlap = (
    leftTexts: string[],
    rightTexts: string[],
): boolean => {
    const leftShingles = leftTexts.map(buildEvidenceShingles)
    for (const rightText of rightTexts) {
        for (const shingle of buildEvidenceShingles(rightText)) {
            if (leftShingles.some((candidate) => candidate.has(shingle))) {
                return true
            }
        }
    }
    return false
}

export function groupExactParentChildEvidence<
    TResult extends GroupableResult,
    TChunkMatch extends GroupableChunkMatch,
    TResultScore extends GroupableResultScore,
>(params: {
    mode: ParentChildGroupingMode
    results: TResult[]
    chunkMatches: TChunkMatch[]
    resultScores: TResultScore[]
    rankingEvidenceByResultId: Record<string, string[]>
}): {
    results: TResult[]
    chunkMatches: TChunkMatch[]
    resultScores: TResultScore[]
    groupedParentResultIdsByAnnotationResultId: Record<string, string>
    diagnostic: ParentChildGroupingDiagnostic
} {
    const diagnostic: ParentChildGroupingDiagnostic = {
        mode: params.mode,
        version: PARENT_CHILD_GROUPING_VERSION,
        evidenceBearingResultCount: Object.values(
            params.rankingEvidenceByResultId,
        ).filter((evidence) => evidence.length > 0).length,
        annotationEvidenceResultCount: params.results.filter(
            (result) =>
                result.type === 'annotation' &&
                (params.rankingEvidenceByResultId[result.id]?.length ?? 0) > 0,
        ).length,
        linkedPairCount: 0,
        evidenceComparedPairCount: 0,
        candidatePairCount: 0,
        pairs: [],
    }
    if (params.mode === 'disabled') {
        return {
            ...params,
            groupedParentResultIdsByAnnotationResultId: {},
            diagnostic,
        }
    }

    const resultById = new Map(
        params.results.map((result, index) => [result.id, { result, index }]),
    )
    const suppressedToKept = new Map<string, string>()
    const keptInsertionIndex = new Map<string, number>()
    const keptScoreSourceId = new Map<string, string>()

    for (const [annotationIndex, annotation] of params.results.entries()) {
        if (annotation.type !== 'annotation') {
            continue
        }
        const annotationEvidence =
            params.rankingEvidenceByResultId[annotation.id] ?? []
        if (annotationEvidence.length === 0) {
            continue
        }

        for (const parentContentId of annotation.parentContentIds ?? []) {
            const parentEntry = resultById.get(parentContentId)
            if (!parentEntry || parentEntry.result.type === 'annotation') {
                continue
            }
            diagnostic.linkedPairCount += 1
            const parentEvidence =
                params.rankingEvidenceByResultId[parentEntry.result.id] ?? []
            if (parentEvidence.length === 0) {
                continue
            }
            diagnostic.evidenceComparedPairCount += 1
            if (!hasExactEvidenceOverlap(annotationEvidence, parentEvidence)) {
                continue
            }

            const keptResultId = annotation.id
            const suppressedResultId = parentEntry.result.id
            diagnostic.candidatePairCount += 1
            diagnostic.pairs.push({
                annotationResultId: annotation.id,
                parentResultId: parentEntry.result.id,
                keptResultId,
                ...(params.mode === 'enabled' ? { suppressedResultId } : {}),
            })
            if (params.mode === 'enabled') {
                suppressedToKept.set(suppressedResultId, keptResultId)
                const representativeIndex = Math.min(
                    annotationIndex,
                    parentEntry.index,
                )
                keptInsertionIndex.set(
                    keptResultId,
                    Math.min(
                        keptInsertionIndex.get(keptResultId) ??
                            Number.POSITIVE_INFINITY,
                        representativeIndex,
                    ),
                )
                if (parentEntry.index < annotationIndex) {
                    keptScoreSourceId.set(keptResultId, suppressedResultId)
                }
            }
        }
    }

    if (params.mode !== 'enabled' || suppressedToKept.size === 0) {
        return {
            ...params,
            groupedParentResultIdsByAnnotationResultId: {},
            diagnostic,
        }
    }

    const groupedParentResultIdsByAnnotationResultId: Record<string, string> =
        {}
    for (const pair of diagnostic.pairs) {
        if (!pair.suppressedResultId) {
            continue
        }
        const currentParentResultId =
            groupedParentResultIdsByAnnotationResultId[pair.annotationResultId]
        if (
            !currentParentResultId ||
            (resultById.get(pair.parentResultId)?.index ??
                Number.POSITIVE_INFINITY) <
                (resultById.get(currentParentResultId)?.index ??
                    Number.POSITIVE_INFINITY)
        ) {
            groupedParentResultIdsByAnnotationResultId[
                pair.annotationResultId
            ] = pair.parentResultId
        }
    }

    const resolveKeptResultId = (resultId: string): string => {
        let resolved = resultId
        while (suppressedToKept.has(resolved)) {
            resolved = suppressedToKept.get(resolved)!
        }
        return resolved
    }
    const originalIndexByResultId = new Map(
        params.results.map((result, index) => [result.id, index]),
    )
    const results = params.results
        .filter((result) => !suppressedToKept.has(result.id))
        .sort((left, right) => {
            const leftIndex =
                keptInsertionIndex.get(left.id) ??
                originalIndexByResultId.get(left.id) ??
                Number.POSITIVE_INFINITY
            const rightIndex =
                keptInsertionIndex.get(right.id) ??
                originalIndexByResultId.get(right.id) ??
                Number.POSITIVE_INFINITY
            return (
                leftIndex - rightIndex ||
                (originalIndexByResultId.get(left.id) ?? 0) -
                    (originalIndexByResultId.get(right.id) ?? 0)
            )
        })
    const keptResultById = new Map(results.map((result) => [result.id, result]))
    const seenChunkMatches = new Set<string>()
    const chunkMatches = params.chunkMatches.flatMap((match) => {
        const resultId = resolveKeptResultId(match.resultId)
        const keptResult = keptResultById.get(resultId)
        if (!keptResult) {
            return []
        }
        const rewritten = {
            ...match,
            resultId,
            contentEntityId: keptResult.contentId ?? resultId,
        }
        const key = `${rewritten.resultId}:${rewritten.sourceContentEntityId}`
        if (seenChunkMatches.has(key)) {
            return []
        }
        seenChunkMatches.add(key)
        return [rewritten]
    })
    const resultScoreById = new Map(
        params.resultScores.map((score) => [score.resultId, score]),
    )
    const resultScores = results.flatMap((result) => {
        const sourceResultId = keptScoreSourceId.get(result.id) ?? result.id
        const sourceScore = resultScoreById.get(sourceResultId)
        return sourceScore
            ? [
                  {
                      ...sourceScore,
                      resultId: result.id,
                  } as TResultScore,
              ]
            : []
    })

    return {
        results,
        chunkMatches,
        resultScores,
        groupedParentResultIdsByAnnotationResultId,
        diagnostic,
    }
}
