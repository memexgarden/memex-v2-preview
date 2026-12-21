import type {
    QdrantFilter,
    QdrantGroupedSearchQuery,
    QdrantSearchStorage,
} from '../features/search/storage/qdrant-search-storage'

export type QdrantLexicalReader = Pick<QdrantSearchStorage, 'queryGroupsBatch'>

const DEFAULT_KEYWORD_GROUP_LIMIT = 10_000

/**
 * English stopword set aligned with Qdrant's built-in `qdrant/bm25` analyzer
 * (Snowball/NLTK English stopwords). Filtering these before per-term BM25
 * intersection prevents stopwords like "of" or "the" inside multi-word
 * keywords (e.g. "state of the art") from yielding empty sparse queries.
 */
const QDRANT_BM25_ENGLISH_STOPWORDS = new Set([
    'a',
    'about',
    'above',
    'after',
    'again',
    'against',
    'ain',
    'all',
    'am',
    'an',
    'and',
    'any',
    'are',
    'aren',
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
    'couldn',
    'd',
    'did',
    'didn',
    'do',
    'does',
    'doesn',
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
    'hadn',
    'has',
    'hasn',
    'have',
    'haven',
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
    'isn',
    'it',
    'its',
    'itself',
    'just',
    'll',
    'm',
    'ma',
    'me',
    'mightn',
    'more',
    'most',
    'mustn',
    'my',
    'myself',
    'needn',
    'no',
    'nor',
    'not',
    'now',
    'o',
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
    're',
    's',
    'same',
    'shan',
    'she',
    'should',
    'shouldn',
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
    've',
    'very',
    'was',
    'wasn',
    'we',
    'were',
    'weren',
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
    'won',
    'wouldn',
    'y',
    'you',
    'your',
    'yours',
    'yourself',
    'yourselves',
])

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function tokenizeSignificantTerms(text: string): string[] {
    const rawTokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
    const unique: string[] = []
    const seen = new Set<string>()
    for (const token of rawTokens) {
        if (QDRANT_BM25_ENGLISH_STOPWORDS.has(token) || seen.has(token)) {
            continue
        }
        seen.add(token)
        unique.push(token)
    }
    return unique
}

interface ParsedWebsearchBranch {
    positiveTerms: string[]
    excludedClauses: string[][]
}

/**
 * Parses `websearch_to_tsquery`-style input (`word1 word2`, `"quoted phrase"`,
 * `OR`, `-negated`, `-"negated phrase"`) into OR branches of positive term
 * conjunctions and excluded term clauses for Qdrant BM25 execution.
 */
function parseViewQueryBranches(text: string): ParsedWebsearchBranch[] {
    const trimmed = text.trim()
    if (!trimmed) {
        return []
    }

    // Split on `OR` or `or` surrounded by whitespace outside quotes.
    const rawBranches: string[] = []
    let current = ''
    let inQuotes = false
    for (let i = 0; i < trimmed.length; i += 1) {
        const ch = trimmed[i]
        if (ch === '"') {
            inQuotes = !inQuotes
            current += ch
            continue
        }
        if (
            !inQuotes &&
            /\s/.test(trimmed[i - 1] ?? '') &&
            (trimmed.slice(i, i + 2) === 'OR' ||
                trimmed.slice(i, i + 2) === 'or') &&
            /\s/.test(trimmed[i + 2] ?? '')
        ) {
            rawBranches.push(current)
            current = ''
            i += 1
            continue
        }
        current += ch
    }
    rawBranches.push(current)

    const branches: ParsedWebsearchBranch[] = []
    const tokenPattern = /(-?"[^"]*"|-\S+|\S+)/g

    for (const rawBranch of rawBranches) {
        const branchText = rawBranch.trim()
        if (!branchText) continue
        const positiveSet = new Set<string>()
        const excludedClauses: string[][] = []

        for (const match of branchText.matchAll(tokenPattern)) {
            const rawToken = match[0]
            if (rawToken.startsWith('-') && rawToken.length > 1) {
                const negatedBody = rawToken.slice(1).replace(/^"|"$/g, '')
                const terms = tokenizeSignificantTerms(negatedBody)
                if (terms.length > 0) {
                    excludedClauses.push(terms)
                }
            } else {
                const positiveBody = rawToken.replace(/^"|"$/g, '')
                for (const term of tokenizeSignificantTerms(positiveBody)) {
                    positiveSet.add(term)
                }
            }
        }

        branches.push({
            positiveTerms: [...positiveSet],
            excludedClauses,
        })
    }

    return branches
}

function intersectContentIdSets(sets: ReadonlyArray<Set<string>>): Set<string> {
    if (sets.length === 0) return new Set()
    const sorted = [...sets].sort((a, b) => a.size - b.size)
    const [smallest, ...rest] = sorted
    const result = new Set<string>()
    for (const id of smallest) {
        if (rest.every((set) => set.has(id))) {
            result.add(id)
        }
    }
    return result
}

async function queryLexicalContentIdsByTerm(params: {
    terms: readonly string[]
    filter: QdrantFilter
    qdrant: QdrantLexicalReader
    limit: number
}): Promise<Map<string, Set<string>>> {
    const uniqueTerms = [...new Set(params.terms.filter((t) => t.length > 0))]
    if (uniqueTerms.length === 0) {
        return new Map()
    }

    const queries: QdrantGroupedSearchQuery[] = uniqueTerms.map((term) => ({
        kind: 'lexical',
        text: term,
        filter: params.filter,
        limit: params.limit,
        groupBy: 'content_id',
        groupSize: 1,
    }))
    const batchResults = await params.qdrant.queryGroupsBatch(queries)
    const map = new Map<string, Set<string>>()
    for (let i = 0; i < uniqueTerms.length; i += 1) {
        const groups = batchResults[i] ?? []
        map.set(uniqueTerms[i], new Set(groups.map((group) => group.id)))
    }
    return map
}

export function hasViewExpressionQueryNode(expression: unknown): boolean {
    if (!isPlainObject(expression)) return false
    const type = expression.type
    if (type === 'query') {
        return (
            typeof expression.text === 'string' &&
            expression.text.trim().length > 0
        )
    }
    if (type === 'not') {
        return hasViewExpressionQueryNode(expression.child)
    }
    if (type === 'group' && Array.isArray(expression.children)) {
        return expression.children.some(hasViewExpressionQueryNode)
    }
    return false
}

export async function resolveViewExpressionQueries(params: {
    expression: unknown
    filter: QdrantFilter
    qdrant?: QdrantLexicalReader
    limit?: number
}): Promise<unknown> {
    if (!hasViewExpressionQueryNode(params.expression)) {
        return params.expression
    }

    const parsedByQueryText = new Map<string, ParsedWebsearchBranch[]>()
    const allTerms = new Set<string>()
    const collect = (node: unknown): void => {
        if (!isPlainObject(node)) return
        if (node.type === 'query') {
            if (typeof node.text !== 'string') return
            const trimmed = node.text.trim()
            if (!trimmed || parsedByQueryText.has(trimmed)) return
            const branches = parseViewQueryBranches(trimmed)
            parsedByQueryText.set(trimmed, branches)
            for (const branch of branches) {
                for (const term of branch.positiveTerms) {
                    allTerms.add(term)
                }
                for (const clause of branch.excludedClauses) {
                    for (const term of clause) {
                        allTerms.add(term)
                    }
                }
            }
            return
        }
        if (node.type === 'not') {
            collect(node.child)
            return
        }
        if (node.type === 'group' && Array.isArray(node.children)) {
            for (const child of node.children) {
                collect(child)
            }
        }
    }
    collect(params.expression)

    let contentIdsByTerm = new Map<string, Set<string>>()
    if (allTerms.size > 0) {
        if (!params.qdrant) {
            throw new Error(
                'Qdrant search is required to match saved-view keyword rules',
            )
        }
        contentIdsByTerm = await queryLexicalContentIdsByTerm({
            terms: [...allTerms],
            filter: params.filter,
            qdrant: params.qdrant,
            limit: params.limit ?? DEFAULT_KEYWORD_GROUP_LIMIT,
        })
    }

    const matchedIdsByQueryText = new Map<string, string[]>()
    for (const [queryText, branches] of parsedByQueryText) {
        const unionIds = new Set<string>()
        for (const branch of branches) {
            if (branch.positiveTerms.length === 0) {
                continue
            }
            const branchMatches = intersectContentIdSets(
                branch.positiveTerms.map(
                    (term) => contentIdsByTerm.get(term) ?? new Set(),
                ),
            )
            if (branchMatches.size === 0) {
                continue
            }
            for (const clause of branch.excludedClauses) {
                const excluded = intersectContentIdSets(
                    clause.map(
                        (term) => contentIdsByTerm.get(term) ?? new Set(),
                    ),
                )
                for (const id of excluded) {
                    branchMatches.delete(id)
                }
            }
            for (const id of branchMatches) {
                unionIds.add(id)
            }
        }
        matchedIdsByQueryText.set(queryText, [...unionIds])
    }

    const enrich = (node: unknown): unknown => {
        if (!isPlainObject(node)) return node
        if (node.type === 'query') {
            if (typeof node.text !== 'string') return { ...node }
            const trimmed = node.text.trim()
            if (!trimmed) return { ...node }
            return {
                ...node,
                matchedContentIds: matchedIdsByQueryText.get(trimmed) ?? [],
            }
        }
        if (node.type === 'not') {
            return {
                ...node,
                child: enrich(node.child),
            }
        }
        if (node.type === 'group' && Array.isArray(node.children)) {
            return {
                ...node,
                children: node.children.map(enrich),
            }
        }
        return { ...node }
    }

    return enrich(params.expression)
}
