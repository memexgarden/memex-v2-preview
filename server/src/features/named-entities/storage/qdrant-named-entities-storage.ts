import { normalizeNamedEntityText } from '@app/common/features/named-entities/types'

export const DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION =
    'memex_named_entities_v1'
export const NAMED_ENTITY_TRGM_THRESHOLD = 0.45

// For binary trigram sets, Jaccard J >= 0.45 implies Cosine C >= 2J / (1 + J) = 0.90 / 1.45 ~= 0.6207.
// Qdrant applies a 0.60 cosine threshold and a result limit. TypeScript
// applies the Jaccard threshold to the candidates Qdrant returns.
const QDRANT_TRGM_COSINE_PREFILTER = 0.6
const MAX_ENTITY_FILTER_CHUNK_SIZE = 5_000
const DEFAULT_MENTION_QUERY_LIMIT = 64
const DEFAULT_FILTER_QUERY_LIMIT = 500

const ASCII_TRIGRAM_ALPHABET = ' 0123456789abcdefghijklmnopqrstuvwxyz'
const ASCII_TRIGRAM_INDEX = new Map<string, number>(
    [...ASCII_TRIGRAM_ALPHABET].map((char, idx) => [char, idx]),
)
const NON_ASCII_INDEX_OFFSET = 65_536
const NON_ASCII_INDEX_SPACE = 2_000_000_000

export interface QdrantNamedEntitiesConfig {
    endpoint: string
    apiKey?: string
    collection: string
    memoryMode: string
    timeoutMs?: number
    fetchImpl?: typeof fetch
}

export interface QdrantNamedEntityAliasRecord {
    id: string
    namedEntityId: string
    alias: string
    normalizedAlias: string
    kind: string
    extractionCertainty: string
    isPrimary: boolean
}

export interface QdrantNamedEntityMentionInput {
    key: string
    text: string
    kind?: string | null
}

export interface QdrantNamedEntityCandidateMatch {
    mentionKey: string
    namedEntityId: string
    matchedAlias: string
    matchMethod: 'exact' | 'prefix' | 'fuzzy'
    similarity: number
}

export interface QdrantAliasPointPayload {
    named_entity_id: string
    alias: string
    normalized_alias: string
    alias_text: string
    kind: string
    extraction_certainty: string
    is_primary: boolean
}

interface QdrantQueryPoint {
    id: string
    score?: number
    payload?: QdrantAliasPointPayload
}

interface QdrantQueryBatchResult {
    points?: QdrantQueryPoint[]
}

interface QdrantScrollResult {
    points?: Array<{ id?: string | number }>
    next_page_offset?: string | number | null
}

/**
 * Splits lowercase text into Unicode alphanumeric words. Pads each word with
 * two leading spaces and one trailing space, then collects unique slices of
 * three UTF-16 code units.
 */
export function extractPgTrigrams(text: string): string[] {
    const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
    const trigrams = new Set<string>()
    for (const word of words) {
        const padded = `  ${word} `
        for (let i = 0; i <= padded.length - 3; i += 1) {
            trigrams.add(padded.slice(i, i + 3))
        }
    }
    return [...trigrams]
}

/**
 * Computes exact PostgreSQL `extensions.similarity(a, b)` (trigram Jaccard similarity).
 */
export function computePgTrgmSimilarity(a: string, b: string): number {
    const trigramsA = extractPgTrigrams(a)
    const trigramsB = extractPgTrigrams(b)
    if (trigramsA.length === 0 || trigramsB.length === 0) {
        return 0
    }
    const setB = new Set(trigramsB)
    let intersection = 0
    for (const trigram of trigramsA) {
        if (setB.has(trigram)) {
            intersection += 1
        }
    }
    const union = trigramsA.length + trigramsB.length - intersection
    return union === 0 ? 0 : intersection / union
}

function fnv1a32(value: string): number {
    let hash = 0x811c9dc5
    for (let i = 0; i < value.length; i += 1) {
        hash ^= value.charCodeAt(i)
        hash = Math.imul(hash, 0x01000193)
    }
    return hash >>> 0
}

function pgTrigramToIndex(trigram: string): number {
    const c0 = ASCII_TRIGRAM_INDEX.get(trigram[0] ?? '')
    const c1 = ASCII_TRIGRAM_INDEX.get(trigram[1] ?? '')
    const c2 = ASCII_TRIGRAM_INDEX.get(trigram[2] ?? '')
    if (c0 !== undefined && c1 !== undefined && c2 !== undefined) {
        return (c0 * 37 + c1) * 37 + c2
    }
    return NON_ASCII_INDEX_OFFSET + (fnv1a32(trigram) % NON_ASCII_INDEX_SPACE)
}

/**
 * Encodes a string's `pg_trgm` trigrams into an L2-normalized Qdrant sparse vector.
 * Dot product between two such vectors equals their cosine similarity.
 */
export function buildPgTrgmSparseVector(text: string): {
    indices: number[]
    values: number[]
} {
    const trigrams = extractPgTrigrams(text)
    if (trigrams.length === 0) {
        return { indices: [], values: [] }
    }
    const uniqueIndices = [...new Set(trigrams.map(pgTrigramToIndex))].sort(
        (a, b) => a - b,
    )
    const weight = 1 / Math.sqrt(uniqueIndices.length)
    return {
        indices: uniqueIndices,
        values: uniqueIndices.map(() => weight),
    }
}

function chunkArray<T>(items: T[], size: number): T[][] {
    const chunks: T[][] = []
    for (let i = 0; i < items.length; i += size) {
        chunks.push(items.slice(i, i + size))
    }
    return chunks
}

function matchMethodOrder(method: 'exact' | 'prefix' | 'fuzzy'): number {
    if (method === 'exact') return 0
    if (method === 'prefix') return 1
    return 2
}

export class QdrantNamedEntitiesStorage {
    private readonly endpoint: string
    private readonly apiKey: string | undefined
    private readonly collection: string
    private readonly memoryMode: string
    private readonly timeoutMs: number
    private readonly fetchImpl: typeof fetch
    private collectionEnsured = false

    constructor(config: QdrantNamedEntitiesConfig) {
        if (!config.endpoint.trim()) {
            throw new Error('Qdrant endpoint is required')
        }
        if (!config.collection.trim()) {
            throw new Error('Qdrant named-entities collection is required')
        }
        this.endpoint = config.endpoint.replace(/\/+$/, '')
        this.apiKey = config.apiKey?.trim() || undefined
        this.collection = config.collection.trim()
        this.memoryMode = config.memoryMode
        this.timeoutMs = config.timeoutMs ?? 30_000
        this.fetchImpl = config.fetchImpl ?? fetch
    }

    getCollectionName(): string {
        return this.collection
    }

    async ensureCollection(options?: { force?: boolean }): Promise<void> {
        if (this.collectionEnsured && !options?.force) {
            return
        }
        const rawMode = this.memoryMode.trim().toLowerCase()
        if (
            rawMode &&
            !['disk', 'tenant', 'balanced', 'ram'].includes(rawMode)
        ) {
            throw new Error(
                `Invalid MEMEX_PERF_QDRANT_MEMORY_MODE "${rawMode}": expected disk, tenant, balanced, or ram`,
            )
        }
        const onDisk = rawMode === 'disk' || rawMode === 'balanced'
        const collectionPath = `/collections/${encodeURIComponent(this.collection)}`
        const exists = await this.request<{ exists?: boolean }>(
            'GET',
            `${collectionPath}/exists`,
        )
        if (!exists?.exists) {
            await this.request('PUT', collectionPath, {
                sparse_vectors: {
                    trigrams: { index: { on_disk: onDisk } },
                    lexical: { modifier: 'idf', index: { on_disk: onDisk } },
                },
                // Without a memory mode, keep Qdrant's default payload storage.
                ...(rawMode ? { on_disk_payload: onDisk } : {}),
            })
        }

        const info = await this.request<{
            config?: {
                params?: {
                    on_disk_payload?: boolean
                    sparse_vectors?: {
                        trigrams?: { index?: { on_disk?: boolean } }
                        lexical?: { index?: { on_disk?: boolean } }
                    }
                }
            }
            payload_schema?: Record<
                string,
                { params?: { on_disk?: boolean } } | undefined
            >
        }>('GET', collectionPath)

        const params = info?.config?.params
        const trigramsOnDisk = Boolean(
            params?.sparse_vectors?.trigrams?.index?.on_disk,
        )
        const lexicalOnDisk = Boolean(
            params?.sparse_vectors?.lexical?.index?.on_disk,
        )
        const payloadOnDisk = Boolean(params?.on_disk_payload)
        const patch: Record<string, unknown> = {}
        if (trigramsOnDisk !== onDisk || lexicalOnDisk !== onDisk) {
            patch.sparse_vectors = {
                trigrams: { index: { on_disk: onDisk } },
                lexical: { index: { on_disk: onDisk } },
            }
        }
        if (rawMode && payloadOnDisk !== onDisk) {
            patch.params = { on_disk_payload: onDisk }
        }
        if (Object.keys(patch).length > 0) {
            await this.request('PATCH', collectionPath, patch)
        }

        const indexSpecs: Array<{
            field_name: string
            field_schema: string | Record<string, unknown>
        }> = [
            { field_name: 'named_entity_id', field_schema: 'uuid' },
            { field_name: 'normalized_alias', field_schema: 'keyword' },
            {
                field_name: 'alias_text',
                field_schema: {
                    type: 'text',
                    tokenizer: 'prefix',
                    min_token_len: 1,
                    lowercase: true,
                },
            },
            { field_name: 'kind', field_schema: 'keyword' },
            { field_name: 'extraction_certainty', field_schema: 'keyword' },
        ]
        const payloadSchema = info?.payload_schema ?? {}
        for (const spec of indexSpecs) {
            const existing = payloadSchema[spec.field_name]
            if (existing) {
                const existingOnDisk = Boolean(existing.params?.on_disk)
                if (existingOnDisk === onDisk) {
                    continue
                }
                await this.request(
                    'DELETE',
                    `${collectionPath}/index/${encodeURIComponent(spec.field_name)}?wait=true`,
                )
            }
            const fieldSchema = onDisk
                ? typeof spec.field_schema === 'string'
                    ? { type: spec.field_schema, on_disk: true }
                    : { ...spec.field_schema, on_disk: true }
                : spec.field_schema
            await this.request('PUT', `${collectionPath}/index?wait=true`, {
                field_name: spec.field_name,
                field_schema: fieldSchema,
            })
        }
        this.collectionEnsured = true
    }

    async upsertAliases(
        aliases: QdrantNamedEntityAliasRecord[],
    ): Promise<void> {
        if (aliases.length === 0) {
            return
        }
        await this.ensureCollection()
        const collectionPath = `/collections/${encodeURIComponent(this.collection)}`
        for (const batch of chunkArray(aliases, 256)) {
            const points = batch.map((record) => {
                const normalized =
                    record.normalizedAlias ||
                    normalizeNamedEntityText(record.alias)
                const trigrams = buildPgTrgmSparseVector(normalized)
                const vector: Record<string, unknown> = {
                    lexical: {
                        text: normalized,
                        model: 'qdrant/bm25',
                    },
                }
                if (trigrams.indices.length > 0) {
                    vector.trigrams = trigrams
                }
                return {
                    id: record.id,
                    vector,
                    payload: {
                        named_entity_id: record.namedEntityId,
                        alias: record.alias,
                        normalized_alias: normalized,
                        alias_text: normalized,
                        kind: record.kind,
                        extraction_certainty: record.extractionCertainty,
                        is_primary: record.isPrimary,
                    } satisfies QdrantAliasPointPayload,
                }
            })
            await this.request('PUT', `${collectionPath}/points?wait=true`, {
                points,
            })
        }
    }

    async deleteByAliasIds(aliasIds: string[]): Promise<void> {
        const uniqueIds = [...new Set(aliasIds.filter(Boolean))]
        if (uniqueIds.length === 0) {
            return
        }
        await this.ensureCollection()
        const collectionPath = `/collections/${encodeURIComponent(this.collection)}`
        for (const chunk of chunkArray(uniqueIds, 1000)) {
            await this.request(
                'POST',
                `${collectionPath}/points/delete?wait=true`,
                {
                    points: chunk,
                },
            )
        }
    }

    async deleteByNamedEntityIds(namedEntityIds: string[]): Promise<void> {
        const uniqueIds = [...new Set(namedEntityIds.filter(Boolean))]
        if (uniqueIds.length === 0) {
            return
        }
        await this.ensureCollection()
        const collectionPath = `/collections/${encodeURIComponent(this.collection)}`
        for (const chunk of chunkArray(
            uniqueIds,
            MAX_ENTITY_FILTER_CHUNK_SIZE,
        )) {
            await this.request(
                'POST',
                `${collectionPath}/points/delete?wait=true`,
                {
                    filter: {
                        must: [
                            {
                                key: 'named_entity_id',
                                match: { any: chunk },
                            },
                        ],
                    },
                },
            )
        }
    }

    async retrieveAliasPayloads(
        aliasIds: string[],
    ): Promise<Map<string, QdrantAliasPointPayload>> {
        const uniqueIds = [...new Set(aliasIds.filter(Boolean))]
        const payloads = new Map<string, QdrantAliasPointPayload>()
        if (uniqueIds.length === 0) {
            return payloads
        }
        await this.ensureCollection()
        const collectionPath = `/collections/${encodeURIComponent(this.collection)}`
        for (const chunk of chunkArray(uniqueIds, 500)) {
            const points =
                (await this.request<QdrantQueryPoint[]>(
                    'POST',
                    `${collectionPath}/points`,
                    {
                        ids: chunk,
                        with_payload: true,
                        with_vector: false,
                    },
                )) ?? []
            for (const point of points) {
                if (typeof point.id === 'string' && point.payload) {
                    payloads.set(point.id, point.payload)
                }
            }
        }
        return payloads
    }

    async scrollAliasIds(params?: {
        offset?: string | number | null
        limit?: number
    }): Promise<{ ids: string[]; nextOffset: string | number | null }> {
        await this.ensureCollection()
        const collectionPath = `/collections/${encodeURIComponent(this.collection)}`
        const body: Record<string, unknown> = {
            limit: params?.limit ?? 500,
            with_payload: false,
            with_vector: false,
        }
        if (params?.offset !== undefined && params.offset !== null) {
            body.offset = params.offset
        }
        const result = await this.request<QdrantScrollResult>(
            'POST',
            `${collectionPath}/points/scroll`,
            body,
        )
        const ids = (result?.points ?? []).flatMap((point) =>
            typeof point.id === 'string' ? [point.id] : [],
        )
        return {
            ids,
            nextOffset: result?.next_page_offset ?? null,
        }
    }

    async countPoints(): Promise<number> {
        await this.ensureCollection()
        const collectionPath = `/collections/${encodeURIComponent(this.collection)}`
        const result = await this.request<{ count?: number }>(
            'POST',
            `${collectionPath}/points/count`,
            { exact: true },
        )
        return typeof result?.count === 'number' ? result.count : 0
    }

    /**
     * Matches query mentions against scoped Qdrant aliases. Prefix matches
     * require a length of at least 3. Fuzzy matches require a length of at
     * least 4 and a trigram similarity of at least 0.45. Results sort by
     * match method, then similarity, then alias.
     */
    async matchQueryMentions(params: {
        mentions: QdrantNamedEntityMentionInput[]
        permittedEntityIds: string[]
        maxCandidatesPerMention?: number
    }): Promise<QdrantNamedEntityCandidateMatch[]> {
        const permittedIds = [
            ...new Set(params.permittedEntityIds.filter(Boolean)),
        ]
        if (permittedIds.length === 0 || params.mentions.length === 0) {
            return []
        }

        const normalizedMentions = params.mentions
            .map((mention) => ({
                key: mention.key,
                normalized: normalizeNamedEntityText(mention.text),
                kindHint: mention.kind?.trim() || null,
            }))
            .filter((mention) => mention.key && mention.normalized.length > 0)

        if (normalizedMentions.length === 0) {
            return []
        }

        const maxCandidatesPerMention = params.maxCandidatesPerMention ?? 32
        const entityChunks = chunkArray(
            permittedIds,
            MAX_ENTITY_FILTER_CHUNK_SIZE,
        )

        const searches: Array<Record<string, unknown>> = []
        const searchMeta: Array<{
            mentionIndex: number
            mode: 'exact_or_prefix' | 'fuzzy'
        }> = []

        for (let mIdx = 0; mIdx < normalizedMentions.length; mIdx += 1) {
            const mention = normalizedMentions[mIdx]!
            for (const entityChunk of entityChunks) {
                const baseMust: Array<Record<string, unknown>> = [
                    {
                        key: 'named_entity_id',
                        match: { any: entityChunk },
                    },
                    {
                        key: 'extraction_certainty',
                        match: { except: ['unlikely'] },
                    },
                ]
                if (mention.kindHint && mention.kindHint !== 'other') {
                    baseMust.push({
                        key: 'kind',
                        match: { value: mention.kindHint },
                    })
                }

                const shouldConditions: Array<Record<string, unknown>> = [
                    {
                        key: 'normalized_alias',
                        match: { value: mention.normalized },
                    },
                ]
                if (mention.normalized.length >= 3) {
                    shouldConditions.push({
                        key: 'alias_text',
                        match: { text: mention.normalized },
                    })
                }
                searches.push({
                    filter: {
                        must: [...baseMust, { should: shouldConditions }],
                    },
                    limit: DEFAULT_MENTION_QUERY_LIMIT,
                    with_payload: true,
                })
                searchMeta.push({
                    mentionIndex: mIdx,
                    mode: 'exact_or_prefix',
                })

                // Fuzzy pg_trgm-equivalent match (length >= 4, similarity >= 0.45)
                if (mention.normalized.length >= 4) {
                    const trigrams = buildPgTrgmSparseVector(mention.normalized)
                    if (trigrams.indices.length > 0) {
                        searches.push({
                            query: trigrams,
                            using: 'trigrams',
                            filter: { must: baseMust },
                            score_threshold: QDRANT_TRGM_COSINE_PREFILTER,
                            limit: DEFAULT_MENTION_QUERY_LIMIT,
                            with_payload: true,
                        })
                        searchMeta.push({
                            mentionIndex: mIdx,
                            mode: 'fuzzy',
                        })
                    }
                }
            }
        }

        const results = await this.queryBatchRaw(searches)

        const byMention = new Map<
            string,
            Map<string, QdrantNamedEntityCandidateMatch>
        >()

        for (let i = 0; i < results.length; i += 1) {
            const meta = searchMeta[i]!
            const mention = normalizedMentions[meta.mentionIndex]!
            const points = results[i]?.points ?? []

            let entityMap = byMention.get(mention.key)
            if (!entityMap) {
                entityMap = new Map()
                byMention.set(mention.key, entityMap)
            }

            for (const point of points) {
                const payload = point.payload
                if (
                    !payload?.named_entity_id ||
                    !payload.normalized_alias ||
                    !payload.alias
                ) {
                    continue
                }
                const normAlias = payload.normalized_alias
                let matchMethod: 'exact' | 'prefix' | 'fuzzy' | null = null
                const similarity = computePgTrgmSimilarity(
                    normAlias,
                    mention.normalized,
                )

                if (normAlias === mention.normalized) {
                    matchMethod = 'exact'
                } else if (
                    mention.normalized.length >= 3 &&
                    normAlias.startsWith(mention.normalized)
                ) {
                    matchMethod = 'prefix'
                } else if (
                    mention.normalized.length >= 4 &&
                    similarity >= NAMED_ENTITY_TRGM_THRESHOLD
                ) {
                    matchMethod = 'fuzzy'
                }

                if (!matchMethod) {
                    continue
                }

                const candidate: QdrantNamedEntityCandidateMatch = {
                    mentionKey: mention.key,
                    namedEntityId: payload.named_entity_id,
                    matchedAlias: payload.alias,
                    matchMethod,
                    similarity,
                }
                const existing = entityMap.get(payload.named_entity_id)
                if (
                    !existing ||
                    compareCandidatePreference(candidate, existing) < 0
                ) {
                    entityMap.set(payload.named_entity_id, candidate)
                }
            }
        }

        const output: QdrantNamedEntityCandidateMatch[] = []
        for (const [, entityMap] of byMention) {
            const ranked = [...entityMap.values()]
                .sort(compareCandidatePreference)
                .slice(0, maxCandidatesPerMention)
            output.push(...ranked)
        }
        return output
    }

    async matchFilterQuery(params: {
        query: string
        permittedEntityIds: string[]
        limit?: number
    }): Promise<string[]> {
        const normalizedQuery = normalizeNamedEntityText(params.query)
        const permittedIds = [
            ...new Set(params.permittedEntityIds.filter(Boolean)),
        ]
        if (!normalizedQuery || permittedIds.length === 0) {
            return []
        }

        const limit = Math.min(
            DEFAULT_FILTER_QUERY_LIMIT,
            Math.max(50, params.limit ?? DEFAULT_FILTER_QUERY_LIMIT),
        )
        const entityChunks = chunkArray(
            permittedIds,
            MAX_ENTITY_FILTER_CHUNK_SIZE,
        )

        const searches: Array<Record<string, unknown>> = []
        const searchModes: Array<'prefix' | 'fuzzy'> = []

        for (const entityChunk of entityChunks) {
            const baseMust: Array<Record<string, unknown>> = [
                {
                    key: 'named_entity_id',
                    match: { any: entityChunk },
                },
                {
                    key: 'extraction_certainty',
                    match: { except: ['unlikely'] },
                },
            ]

            // Exact + multi-token AND-prefix match (replaces Postgres `LIKE` + `to_tsvector('simple')`)
            searches.push({
                filter: {
                    must: [
                        ...baseMust,
                        {
                            should: [
                                {
                                    key: 'normalized_alias',
                                    match: { value: normalizedQuery },
                                },
                                {
                                    key: 'alias_text',
                                    match: { text: normalizedQuery },
                                },
                            ],
                        },
                    ],
                },
                limit,
                with_payload: true,
            })
            searchModes.push('prefix')

            // Typo-tolerant trigram search (length >= 4, exact pg_trgm similarity >= 0.45)
            if (normalizedQuery.length >= 4) {
                const trigrams = buildPgTrgmSparseVector(normalizedQuery)
                if (trigrams.indices.length > 0) {
                    searches.push({
                        query: trigrams,
                        using: 'trigrams',
                        filter: { must: baseMust },
                        score_threshold: QDRANT_TRGM_COSINE_PREFILTER,
                        limit,
                        with_payload: true,
                    })
                    searchModes.push('fuzzy')
                }
            }
        }

        const results = await this.queryBatchRaw(searches)
        const matchedIds = new Set<string>()

        for (let i = 0; i < results.length; i += 1) {
            const mode = searchModes[i]!
            const points = results[i]?.points ?? []
            for (const point of points) {
                const payload = point.payload
                if (!payload?.named_entity_id || !payload.normalized_alias) {
                    continue
                }
                if (mode === 'prefix') {
                    matchedIds.add(payload.named_entity_id)
                } else {
                    const similarity = computePgTrgmSimilarity(
                        payload.normalized_alias,
                        normalizedQuery,
                    )
                    if (similarity >= NAMED_ENTITY_TRGM_THRESHOLD) {
                        matchedIds.add(payload.named_entity_id)
                    }
                }
            }
        }

        return [...matchedIds]
    }

    private async queryBatchRaw(
        searches: Array<Record<string, unknown>>,
    ): Promise<QdrantQueryBatchResult[]> {
        if (searches.length === 0) {
            return []
        }
        const collectionPath = `/collections/${encodeURIComponent(this.collection)}`
        return (
            (await this.request<QdrantQueryBatchResult[]>(
                'POST',
                `${collectionPath}/points/query/batch`,
                { searches },
            )) ?? []
        )
    }

    private async request<T>(
        method: string,
        path: string,
        body?: unknown,
    ): Promise<T> {
        const headers: Record<string, string> = {}
        if (body !== undefined) {
            headers['Content-Type'] = 'application/json'
        }
        if (this.apiKey) {
            headers['api-key'] = this.apiKey
        }
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), this.timeoutMs)
        let response: Response
        let text: string
        try {
            response = await this.fetchImpl(`${this.endpoint}${path}`, {
                method,
                headers,
                body: body !== undefined ? JSON.stringify(body) : undefined,
                signal: controller.signal,
            })
            text = await response.text()
        } catch (error) {
            throw new Error(
                `Qdrant named-entities request ${method} ${path} failed: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            )
        } finally {
            clearTimeout(timeout)
        }
        let parsed:
            | {
                  result?: T
                  status?: { error?: string } | string
              }
            | undefined
        try {
            parsed = text ? (JSON.parse(text) as typeof parsed) : undefined
        } catch {
            if (response.ok) {
                throw new Error(
                    `Qdrant named-entities ${method} ${path} returned invalid JSON`,
                )
            }
        }
        if (!response.ok) {
            const detail =
                (typeof parsed?.status === 'object'
                    ? parsed.status?.error
                    : undefined) ||
                text ||
                response.statusText
            throw new Error(
                `Qdrant named-entities ${method} ${path} failed (${response.status}): ${detail}`,
            )
        }
        if (parsed?.result == null) {
            throw new Error(
                `Qdrant named-entities ${method} ${path} returned no result`,
            )
        }
        return parsed.result
    }
}

function compareCandidatePreference(
    a: QdrantNamedEntityCandidateMatch,
    b: QdrantNamedEntityCandidateMatch,
): number {
    const orderDiff =
        matchMethodOrder(a.matchMethod) - matchMethodOrder(b.matchMethod)
    if (orderDiff !== 0) return orderDiff
    if (b.similarity !== a.similarity) return b.similarity - a.similarity
    return a.matchedAlias.localeCompare(b.matchedAlias)
}

export type QdrantNamedEntitiesStorageInterface = Pick<
    QdrantNamedEntitiesStorage,
    | 'getCollectionName'
    | 'ensureCollection'
    | 'upsertAliases'
    | 'deleteByAliasIds'
    | 'deleteByNamedEntityIds'
    | 'retrieveAliasPayloads'
    | 'scrollAliasIds'
    | 'countPoints'
    | 'matchQueryMentions'
    | 'matchFilterQuery'
>
