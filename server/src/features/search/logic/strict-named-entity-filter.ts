import type { QdrantSearchStorage } from '../storage/qdrant-search-storage'

export interface StrictNamedEntityBranchRequirement {
    required_anchor_key_groups: string[][]
    forbidden_anchor_keys: string[]
}

export interface StrictNamedEntityChunkRequirement {
    search_chunk_id: string
    branches: StrictNamedEntityBranchRequirement[]
}

export interface StrictNamedEntityAnchorGroupInput {
    key: string
    exactTerms: string[]
}

interface ParsedQueryBranch {
    positiveTokens: string[]
    excludedTokens: string[]
}

const MAX_CHUNK_IDS_PER_QUERY = 2_000

// Standard Snowball English stopwords shared by Qdrant `qdrant/bm25` and PostgreSQL `english`.
const ENGLISH_STOPWORDS = new Set([
    'a',
    'about',
    'above',
    'after',
    'again',
    'against',
    'all',
    'am',
    'an',
    'and',
    'any',
    'are',
    'as',
    'at',
    'be',
    'because',
    'been',
    'before',
    'being',
    'below',
    'between',
    'both',
    'but',
    'by',
    'can',
    'did',
    'do',
    'does',
    'doing',
    'don',
    'down',
    'during',
    'each',
    'few',
    'for',
    'from',
    'further',
    'had',
    'has',
    'have',
    'having',
    'he',
    'her',
    'here',
    'hers',
    'herself',
    'him',
    'himself',
    'his',
    'how',
    'i',
    'if',
    'in',
    'into',
    'is',
    'it',
    'its',
    'itself',
    'just',
    'me',
    'more',
    'most',
    'my',
    'myself',
    'no',
    'nor',
    'not',
    'now',
    'of',
    'off',
    'on',
    'once',
    'only',
    'or',
    'other',
    'our',
    'ours',
    'ourselves',
    'out',
    'over',
    'own',
    's',
    'same',
    'she',
    'should',
    'so',
    'some',
    'such',
    't',
    'than',
    'that',
    'the',
    'their',
    'theirs',
    'them',
    'themselves',
    'then',
    'there',
    'these',
    'they',
    'this',
    'those',
    'through',
    'to',
    'too',
    'under',
    'until',
    'up',
    'very',
    'was',
    'we',
    'were',
    'what',
    'when',
    'where',
    'which',
    'while',
    'who',
    'whom',
    'why',
    'will',
    'with',
    'you',
    'your',
    'yours',
    'yourself',
    'yourselves',
])

function extractContentTokens(value: string): string[] {
    const raw = value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
    const tokens: string[] = []
    for (const token of raw) {
        if (!ENGLISH_STOPWORDS.has(token)) {
            tokens.push(token)
        }
    }
    return tokens
}

function normalizeAnchorToken(token: string): string {
    if (token.length > 4 && token.endsWith('ies')) {
        return `${token.slice(0, -3)}y`
    }
    if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) {
        return token.slice(0, -1)
    }
    return token
}

/**
 * Parses a query string into Disjunctive Normal Form (OR of AND-branches) matching
 * PostgreSQL `plainto_tsquery` (`AND` mode) and `websearch_to_tsquery` (`WEBSEARCH` mode).
 *
 * Note on quoted phrases in `WEBSEARCH` mode: Qdrant `qdrant/bm25` evaluates token
 * presence rather than adjacent-position `<->`, so quoted phrases require all
 * non-stopword tokens inside the quotes to be present in the chunk.
 */
export function parseStrictQueryToDnfBranches(
    queryText: string,
    matchMode: string,
): ParsedQueryBranch[] {
    const trimmed = queryText.trim()
    if (!trimmed) {
        return []
    }

    if (matchMode.toUpperCase() === 'AND') {
        const tokens = [...new Set(extractContentTokens(trimmed))]
        return tokens.length > 0
            ? [{ positiveTokens: tokens, excludedTokens: [] }]
            : []
    }

    const rawElements: Array<
        { type: 'or' } | { type: 'term'; negated: boolean; tokens: string[] }
    > = []

    const tokenPattern = /(-?)"([^"]*)"|([^\s]+)/gu
    let match: RegExpExecArray | null
    while ((match = tokenPattern.exec(trimmed)) !== null) {
        if (match[2] !== undefined) {
            const negated = match[1] === '-'
            const tokens = extractContentTokens(match[2])
            if (tokens.length > 0) {
                rawElements.push({ type: 'term', negated, tokens })
            }
            continue
        }
        const rawWord = match[3] ?? ''
        if (!rawWord) continue
        if (/^or$/i.test(rawWord)) {
            rawElements.push({ type: 'or' })
            continue
        }
        const negated = rawWord.startsWith('-') && rawWord.length > 1
        const body = negated ? rawWord.slice(1) : rawWord
        const tokens = extractContentTokens(body)
        if (tokens.length > 0) {
            rawElements.push({ type: 'term', negated, tokens })
        }
    }

    const branches: ParsedQueryBranch[] = []
    let currentPos = new Set<string>()
    let currentNeg = new Set<string>()

    const flushBranch = () => {
        if (currentPos.size > 0 || currentNeg.size > 0) {
            branches.push({
                positiveTokens: [...currentPos],
                excludedTokens: [...currentNeg],
            })
        }
        currentPos = new Set<string>()
        currentNeg = new Set<string>()
    }

    for (let i = 0; i < rawElements.length; i += 1) {
        const el = rawElements[i]!
        if (el.type === 'or') {
            const hasBefore = currentPos.size > 0 || currentNeg.size > 0
            const hasAfter = rawElements
                .slice(i + 1)
                .some((next) => next.type === 'term')
            if (hasBefore && hasAfter) {
                flushBranch()
            }
            continue
        }
        const target = el.negated ? currentNeg : currentPos
        for (const token of el.tokens) {
            target.add(token)
        }
    }
    flushBranch()

    return branches
}

function buildAnchorKeysByToken(
    anchorGroups: StrictNamedEntityAnchorGroupInput[],
): Map<string, string[]> {
    const byToken = new Map<string, Set<string>>()
    for (const group of anchorGroups) {
        const key = group.key.trim()
        if (!key) continue
        for (const term of group.exactTerms) {
            for (const token of extractContentTokens(term)) {
                for (const variant of [token, normalizeAnchorToken(token)]) {
                    let keys = byToken.get(variant)
                    if (!keys) {
                        keys = new Set<string>()
                        byToken.set(variant, keys)
                    }
                    keys.add(key)
                }
            }
        }
    }
    const result = new Map<string, string[]>()
    for (const [token, keys] of byToken) {
        result.set(token, [...keys].sort())
    }
    return result
}

function getCoveringAnchorKeys(
    token: string,
    anchorKeysByToken: Map<string, string[]>,
): string[] {
    const direct = anchorKeysByToken.get(token)
    const normalized = anchorKeysByToken.get(normalizeAnchorToken(token))
    if (!direct && !normalized) return []
    if (!normalized || direct === normalized) return direct ?? []
    if (!direct) return normalized
    return [...new Set([...direct, ...normalized])].sort()
}

function chunkArray<T>(items: T[], size: number): T[][] {
    const chunks: T[][] = []
    for (let i = 0; i < items.length; i += size) {
        chunks.push(items.slice(i, i + size))
    }
    return chunks
}

/**
 * Evaluates the strict named-entity text filter in Qdrant (`qdrant/bm25` lexical
 * channel) over candidate named-entity chunks and compiles per-chunk anchor-key
 * requirements for SQL composition (`qdrant_hybrid_search_v1_internal` and
 * `qdrant_rerank_candidates_v1_internal`).
 */
export async function computeStrictNamedEntityChunkRequirements(params: {
    qdrant: Pick<QdrantSearchStorage, 'queryBatch'>
    queryText: string
    matchMode: string
    candidateChunkIds: string[]
    anchorGroups: StrictNamedEntityAnchorGroupInput[]
    signal?: AbortSignal
}): Promise<StrictNamedEntityChunkRequirement[]> {
    const uniqueChunkIds = [
        ...new Set(params.candidateChunkIds.filter(Boolean)),
    ]
    if (uniqueChunkIds.length === 0) {
        return []
    }

    const branches = parseStrictQueryToDnfBranches(
        params.queryText,
        params.matchMode,
    )
    if (branches.length === 0) {
        // Matches PostgreSQL `tsvector @@ ''::tsquery` === false when query has only stopwords.
        return []
    }

    const uniqueTokens = [
        ...new Set(
            branches.flatMap((branch) => [
                ...branch.positiveTokens,
                ...branch.excludedTokens,
            ]),
        ),
    ]

    const matchedChunksByToken = new Map<string, Set<string>>()
    for (const token of uniqueTokens) {
        matchedChunksByToken.set(token, new Set<string>())
    }

    const chunkBatches = chunkArray(uniqueChunkIds, MAX_CHUNK_IDS_PER_QUERY)
    const queries: Array<{
        kind: 'lexical'
        text: string
        filter: { must: Array<{ has_id: string[] }> }
        limit: number
    }> = []
    const queryTokens: string[] = []

    for (const token of uniqueTokens) {
        for (const chunkBatch of chunkBatches) {
            queries.push({
                kind: 'lexical',
                text: token,
                filter: { must: [{ has_id: chunkBatch }] },
                limit: chunkBatch.length,
            })
            queryTokens.push(token)
        }
    }

    if (queries.length > 0) {
        const batchResults = await params.qdrant.queryBatch(queries, {
            signal: params.signal,
        })
        for (let i = 0; i < batchResults.length; i += 1) {
            const token = queryTokens[i]!
            const targetSet = matchedChunksByToken.get(token)!
            for (const hit of batchResults[i] ?? []) {
                targetSet.add(hit.id)
            }
        }
    }

    const anchorKeysByToken = buildAnchorKeysByToken(params.anchorGroups)
    const requirements: StrictNamedEntityChunkRequirement[] = []

    for (const chunkId of uniqueChunkIds) {
        const survivingBranches: StrictNamedEntityBranchRequirement[] = []

        for (const branch of branches) {
            let disqualified = false
            const forbiddenAnchorKeys = new Set<string>()
            const requiredAnchorKeyGroups: string[][] = []

            for (const excludedToken of branch.excludedTokens) {
                if (matchedChunksByToken.get(excludedToken)?.has(chunkId)) {
                    disqualified = true
                    break
                }
                for (const key of getCoveringAnchorKeys(
                    excludedToken,
                    anchorKeysByToken,
                )) {
                    forbiddenAnchorKeys.add(key)
                }
            }
            if (disqualified) continue

            for (const positiveToken of branch.positiveTokens) {
                if (matchedChunksByToken.get(positiveToken)?.has(chunkId)) {
                    continue
                }
                const coveringKeys = getCoveringAnchorKeys(
                    positiveToken,
                    anchorKeysByToken,
                )
                if (coveringKeys.length === 0) {
                    disqualified = true
                    break
                }
                requiredAnchorKeyGroups.push(coveringKeys)
            }
            if (disqualified) continue

            survivingBranches.push({
                required_anchor_key_groups: requiredAnchorKeyGroups,
                forbidden_anchor_keys: [...forbiddenAnchorKeys].sort(),
            })
        }

        if (survivingBranches.length > 0) {
            requirements.push({
                search_chunk_id: chunkId,
                branches: survivingBranches,
            })
        }
    }

    return requirements
}
