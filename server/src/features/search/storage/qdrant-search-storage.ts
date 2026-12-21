import { getEnv } from '../../../utils/env'

export const QDRANT_DENSE_DIMENSIONS = 1536
export const QDRANT_DENSE_VECTOR = 'dense'
export const QDRANT_LEXICAL_VECTOR = 'lexical'
export const QDRANT_DENSE_QUANTIZATION_CONFIG = {
    scalar: {
        type: 'int8',
        quantile: 0.99,
        always_ram: true,
    },
} as const

export interface QdrantFilter {
    must?: QdrantCondition[]
    should?: QdrantCondition[]
    must_not?: QdrantCondition[]
}

export type QdrantCondition =
    | QdrantFilter
    | {
          key: string
          match:
              | { value: string | number | boolean }
              | { any: string[] | number[] }
              | { text: string }
      }
    | {
          key: string
          range: {
              gt?: number | string
              gte?: number | string
              lt?: number | string
              lte?: number | string
          }
      }
    | { nested: { key: string; filter: QdrantFilter } }
    | { is_empty: { key: string } }
    | { is_null: { key: string } }
    | { has_id: string[] }

export interface QdrantPayload {
    content_id: string
    revision: number
    chunk_type?: string
    user_ids?: string[]
}

export interface QdrantPoint {
    id: string
    dense?: number[] | null
    text: string
    payload: QdrantPayload
}

export interface QdrantDenseVectorUpdate {
    id: string
    dense: number[]
}

export type QdrantSearchQuery = {
    filter: QdrantFilter
    limit: number
    scoreThreshold?: number
    // HNSW search width; Qdrant otherwise searches max(limit, ef_construct) wide.
    hnswEf?: number
} & ({ kind: 'dense'; vector: number[] } | { kind: 'lexical'; text: string })

export type QdrantGroupedSearchQuery = QdrantSearchQuery & {
    groupBy: 'content_id'
    groupSize: number
}

export interface QdrantSearchHit {
    id: string
    score: number
    payload: QdrantPayload
}

export interface QdrantChunkScore {
    id: string
    score: number
}

export interface QdrantSearchGroup {
    id: string
    hits: QdrantSearchHit[]
}

export interface QdrantSearchStorageConfig {
    endpoint: string
    apiKey: string
    collection: string
    timeoutMs?: number
    fetch?: typeof fetch
}

export interface QdrantCollectionStorageInfo {
    denseOnDisk: boolean | null
    lexicalIndexOnDisk: boolean | null
    onDiskPayload: boolean | null
    quantization: unknown
}

export interface QdrantCollectionInfo {
    status: string
    optimizerStatus: unknown
    pointsCount: number | null
    indexedVectorsCount: number | null
    storage?: QdrantCollectionStorageInfo
}

export interface QdrantSnapshot {
    name: string
    size: number
    checksum: string | null
    creationTime: string | null
}

const PAYLOAD_INDEXES: Record<
    string,
    'keyword' | 'integer' | 'bool' | 'datetime' | 'uuid'
> = {
    content_id: 'keyword',
    revision: 'integer',
    chunk_type: 'keyword',
    user_ids: 'uuid',
}

function record(value: unknown, label: string): Record<string, unknown> {
    if (typeof value !== 'object' || value == null || Array.isArray(value)) {
        throw new Error(`Invalid Qdrant ${label}`)
    }
    return value as Record<string, unknown>
}

function optionalRecord(value: unknown): Record<string, unknown> | null {
    if (typeof value !== 'object' || value == null || Array.isArray(value)) {
        return null
    }
    return value as Record<string, unknown>
}

export type QdrantMemoryMode = 'disk' | 'tenant' | 'balanced' | 'ram'

interface QdrantMemoryModeProfile {
    mode: QdrantMemoryMode
    quantizationAlwaysRam: boolean
    onDiskPayload: boolean
    sparseIndexOnDisk: boolean
    hnswOnDisk: boolean
    payloadIndexOnDisk: boolean
}

function resolveQdrantMemoryModeProfile(): QdrantMemoryModeProfile {
    const raw = getEnv('MEMEX_PERF_QDRANT_MEMORY_MODE').trim().toLowerCase()
    if (!raw || raw === 'tenant') {
        // Keep keyword search and graph navigation fast. Dense vectors and
        // their quantized copies are paged in as individual libraries search.
        return {
            mode: 'tenant',
            quantizationAlwaysRam: false,
            onDiskPayload: true,
            sparseIndexOnDisk: false,
            hnswOnDisk: false,
            payloadIndexOnDisk: true,
        }
    }
    if (raw === 'ram') {
        return {
            mode: 'ram',
            quantizationAlwaysRam: true,
            onDiskPayload: false,
            sparseIndexOnDisk: false,
            hnswOnDisk: false,
            payloadIndexOnDisk: false,
        }
    }
    if (raw === 'balanced') {
        return {
            mode: 'balanced',
            quantizationAlwaysRam: true,
            onDiskPayload: true,
            sparseIndexOnDisk: true,
            hnswOnDisk: true,
            payloadIndexOnDisk: true,
        }
    }
    if (raw === 'disk') {
        return {
            mode: 'disk',
            quantizationAlwaysRam: false,
            onDiskPayload: true,
            sparseIndexOnDisk: true,
            hnswOnDisk: true,
            payloadIndexOnDisk: true,
        }
    }
    throw new Error(
        `Invalid MEMEX_PERF_QDRANT_MEMORY_MODE "${raw}": expected disk, tenant, balanced, or ram`,
    )
}

function denseQuantizationConfig(alwaysRam: boolean) {
    return {
        scalar: {
            type: QDRANT_DENSE_QUANTIZATION_CONFIG.scalar.type,
            quantile: QDRANT_DENSE_QUANTIZATION_CONFIG.scalar.quantile,
            always_ram: alwaysRam,
        },
    }
}

function hasExpectedDenseQuantization(
    config: Record<string, unknown>,
    alwaysRam: boolean,
): boolean {
    const quantization = optionalRecord(config.quantization_config)
    const scalar = optionalRecord(quantization?.scalar)
    if (!scalar) return false
    return (
        scalar.type === QDRANT_DENSE_QUANTIZATION_CONFIG.scalar.type &&
        scalar.always_ram === alwaysRam &&
        typeof scalar.quantile === 'number' &&
        Math.abs(
            scalar.quantile - QDRANT_DENSE_QUANTIZATION_CONFIG.scalar.quantile,
        ) < 1e-6
    )
}

function extractCollectionStorageInfo(
    info: Record<string, unknown>,
): QdrantCollectionStorageInfo | undefined {
    const config = optionalRecord(info.config)
    if (!config) return undefined
    const params = optionalRecord(config.params)
    const vectors = optionalRecord(params?.vectors)
    const dense = optionalRecord(vectors?.[QDRANT_DENSE_VECTOR])
    const sparseVectors = optionalRecord(params?.sparse_vectors)
    const lexical = optionalRecord(sparseVectors?.[QDRANT_LEXICAL_VECTOR])
    const lexicalIndex = optionalRecord(lexical?.index)
    return {
        denseOnDisk: typeof dense?.on_disk === 'boolean' ? dense.on_disk : null,
        lexicalIndexOnDisk:
            typeof lexicalIndex?.on_disk === 'boolean'
                ? lexicalIndex.on_disk
                : null,
        onDiskPayload:
            typeof params?.on_disk_payload === 'boolean'
                ? params.on_disk_payload
                : null,
        quantization: config.quantization_config ?? null,
    }
}

function validateVector(vector: number[]): void {
    if (
        vector.length !== QDRANT_DENSE_DIMENSIONS ||
        !vector.every(Number.isFinite) ||
        !vector.some((value) => value !== 0)
    ) {
        throw new Error(
            `Qdrant dense vectors must contain ${QDRANT_DENSE_DIMENSIONS} finite values and have nonzero magnitude`,
        )
    }
}

function validateId(id: string): void {
    if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            id,
        )
    ) {
        throw new Error('Qdrant point and content IDs must be UUIDs')
    }
}

function validateUserIds(userIds: unknown): string[] {
    if (!Array.isArray(userIds)) {
        throw new Error('Qdrant user_ids must be an array of UUIDs')
    }
    for (const userId of userIds) {
        if (typeof userId !== 'string') {
            throw new Error('Qdrant user_ids must contain only UUID strings')
        }
        validateId(userId)
    }
    return [...new Set(userIds)].sort()
}

function snapshot(value: unknown): QdrantSnapshot {
    const result = record(value, 'snapshot')
    if (
        typeof result.name !== 'string' ||
        typeof result.size !== 'number' ||
        !Number.isFinite(result.size) ||
        result.size < 0
    ) {
        throw new Error('Invalid Qdrant snapshot')
    }
    const creationTime =
        typeof result.creation_time === 'string' ? result.creation_time : null
    return {
        name: result.name,
        size: result.size,
        checksum: typeof result.checksum === 'string' ? result.checksum : null,
        // Qdrant serializes UTC snapshot times as a naive ISO datetime.
        creationTime:
            creationTime && !/(?:Z|[+-]\d\d:\d\d)$/.test(creationTime)
                ? `${creationTime}Z`
                : creationTime,
    }
}

function allowsPrivateHttp(hostname: string): boolean {
    // URL.hostname already canonicalizes IPv4 and bracketed IPv6 literals.
    const host = hostname.replace(/\.$/, '')
    if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '[::1]' ||
        host.endsWith('.internal') ||
        host.endsWith('.local') ||
        host.endsWith('.svc') ||
        /^\[f[cd][0-9a-f]{2}:/.test(host) ||
        /^(?:10\.\d+|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+$/.test(host)
    ) {
        return true
    }

    // A bare service name depends on the deployment's DNS search domain.
    return (
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname) &&
        host === getEnv('QDRANT_PRIVATE_HTTP_HOST').trim().toLowerCase()
    )
}

/** Persistence only. The synchronization queue owns per-content serialization and revisions. */
export class QdrantSearchStorage {
    private readonly endpoint: string
    private readonly fetchFn: typeof fetch
    private readonly timeoutMs: number
    private readonly collectionPath: string

    constructor(private readonly config: QdrantSearchStorageConfig) {
        const url = new URL(config.endpoint)
        if (
            url.protocol !== 'https:' &&
            !(url.protocol === 'http:' && allowsPrivateHttp(url.hostname))
        ) {
            throw new Error(
                'Qdrant requires HTTPS except for private network hosts',
            )
        }
        if (url.username || url.password || url.search || url.hash) {
            throw new Error(
                'Qdrant endpoint must not contain credentials, query parameters, or a fragment',
            )
        }
        if (
            !config.apiKey.trim() ||
            !/^[a-zA-Z0-9_-]+$/.test(config.collection)
        ) {
            throw new Error(
                'Qdrant requires an API key and a valid versioned collection name',
            )
        }
        this.timeoutMs = config.timeoutMs ?? 30_000
        if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs <= 0) {
            throw new Error('Qdrant timeout must be a positive integer')
        }
        this.endpoint = url.toString().replace(/\/$/, '')
        this.fetchFn = config.fetch ?? fetch
        this.collectionPath = `/collections/${encodeURIComponent(config.collection)}`
    }

    getCollectionName(): string {
        return this.config.collection
    }

    getSyncTarget(): string {
        return `${this.endpoint}${this.collectionPath}`
    }

    async ensureCollection(): Promise<void> {
        const memoryProfile = resolveQdrantMemoryModeProfile()
        const targetQuantization = denseQuantizationConfig(
            memoryProfile.quantizationAlwaysRam,
        )
        const exists = record(
            await this.request('GET', `${this.collectionPath}/exists`),
            'collection existence',
        )
        if (typeof exists.exists !== 'boolean')
            throw new Error('Invalid Qdrant collection existence')
        if (!exists.exists) {
            await this.request('PUT', this.collectionPath, {
                vectors: {
                    [QDRANT_DENSE_VECTOR]: {
                        size: QDRANT_DENSE_DIMENSIONS,
                        distance: 'Cosine',
                        // Keep raw float32 vectors on disk; quantization/indexes follow memory mode.
                        on_disk: true,
                    },
                },
                sparse_vectors: {
                    [QDRANT_LEXICAL_VECTOR]: {
                        modifier: 'idf',
                        index: { on_disk: memoryProfile.sparseIndexOnDisk },
                    },
                },
                quantization_config: targetQuantization,
                on_disk_payload: memoryProfile.onDiskPayload,
                // Shared points belong to overlapping scopes; retain the ordinary cross-scope HNSW graph.
                hnsw_config: {
                    m: 16,
                    ef_construct: 100,
                    ...(memoryProfile.hnswOnDisk ? { on_disk: true } : {}),
                },
                replication_factor: 1,
                write_consistency_factor: 1,
            })
        }
        const info = record(
            await this.request('GET', this.collectionPath),
            'collection info',
        )
        const config = record(info.config, 'collection config')
        const params = record(config.params, 'collection params')
        const dense = record(
            record(params.vectors, 'vectors')[QDRANT_DENSE_VECTOR],
            'dense vector config',
        )
        const lexical = record(
            record(params.sparse_vectors, 'sparse vectors')[
                QDRANT_LEXICAL_VECTOR
            ],
            'lexical vector config',
        )
        if (
            dense.size !== QDRANT_DENSE_DIMENSIONS ||
            dense.distance !== 'Cosine' ||
            lexical.modifier !== 'idf'
        ) {
            throw new Error(
                'Qdrant collection is incompatible; use a new collection version',
            )
        }
        const lexicalIndex = optionalRecord(lexical.index)
        const hnswConfig = optionalRecord(config.hnsw_config)
        const patch: Record<string, unknown> = {}
        if (memoryProfile.mode === 'tenant' && dense.on_disk !== true) {
            // Unpinned quantization inherits the raw vector's placement.
            patch.vectors = { [QDRANT_DENSE_VECTOR]: { on_disk: true } }
        }
        if (
            !hasExpectedDenseQuantization(
                config,
                memoryProfile.quantizationAlwaysRam,
            )
        ) {
            patch.quantization_config = targetQuantization
        }
        if (lexicalIndex?.on_disk !== memoryProfile.sparseIndexOnDisk) {
            patch.sparse_vectors = {
                [QDRANT_LEXICAL_VECTOR]: {
                    index: { on_disk: memoryProfile.sparseIndexOnDisk },
                },
            }
        }
        if (params.on_disk_payload !== memoryProfile.onDiskPayload) {
            patch.params = { on_disk_payload: memoryProfile.onDiskPayload }
        }
        if (Boolean(hnswConfig?.on_disk) !== memoryProfile.hnswOnDisk) {
            patch.hnsw_config = { on_disk: memoryProfile.hnswOnDisk }
        }
        if (Object.keys(patch).length > 0) {
            const updated = await this.request(
                'PATCH',
                this.collectionPath,
                patch,
            )
            if (updated !== true) {
                throw new Error('Qdrant collection update was not completed')
            }
        }
        const schema = record(info.payload_schema, 'payload schema')
        for (const [field, type] of Object.entries(PAYLOAD_INDEXES)) {
            const tenant =
                field === 'user_ids' && memoryProfile.mode === 'tenant'
            const onDisk = !tenant && memoryProfile.payloadIndexOnDisk
            if (schema[field] != null) {
                const existing = record(schema[field], 'payload index')
                if (existing.data_type !== type) {
                    throw new Error(
                        `Qdrant payload index ${field} has an incompatible type`,
                    )
                }
                const indexParams = optionalRecord(existing.params)
                if (
                    Boolean(indexParams?.on_disk) === onDisk &&
                    Boolean(indexParams?.is_tenant) === tenant
                ) {
                    continue
                }
                await this.request(
                    'DELETE',
                    `${this.collectionPath}/index/${encodeURIComponent(field)}?wait=true`,
                )
            }
            const fieldSchema = tenant
                ? { type, is_tenant: true, on_disk: false }
                : onDisk
                  ? { type, on_disk: true }
                  : type
            const created = record(
                await this.request(
                    'PUT',
                    `${this.collectionPath}/index?wait=true`,
                    { field_name: field, field_schema: fieldSchema },
                ),
                'index result',
            )
            if (created.status !== 'completed')
                throw new Error(
                    `Qdrant payload index ${field} was not completed`,
                )
        }
    }

    async upsertPoints(
        points: QdrantPoint[],
        updateMode: 'upsert' | 'insert_only' = 'upsert',
    ): Promise<void> {
        if (points.length === 0) return
        for (const point of points) {
            validateId(point.id)
            validateId(point.payload.content_id)
            if (
                !Number.isSafeInteger(point.payload.revision) ||
                point.payload.revision < 0
            ) {
                throw new Error(
                    'Qdrant point revision must be a nonnegative safe integer',
                )
            }
            if (
                point.payload.chunk_type != null &&
                typeof point.payload.chunk_type !== 'string'
            ) {
                throw new Error('Invalid Qdrant chunk type')
            }
            if (point.payload.user_ids != null) {
                validateUserIds(point.payload.user_ids)
            }
            if (point.dense != null) validateVector(point.dense)
            if (!point.text.trim())
                throw new Error('Qdrant lexical input must not be empty')
        }
        // Full upserts overwrite the entire point, including removing a previously present dense vector.
        await this.write('PUT', '/points', {
            update_mode: updateMode,
            points: points.map((point) => ({
                id: point.id,
                vector: {
                    ...(point.dense != null
                        ? { [QDRANT_DENSE_VECTOR]: point.dense }
                        : {}),
                    [QDRANT_LEXICAL_VECTOR]: {
                        text: point.text,
                        model: 'qdrant/bm25',
                    },
                },
                // Allowlist at the final persistence boundary, including when
                // an older source RPC still returns relational metadata.
                payload: {
                    content_id: point.payload.content_id,
                    revision: point.payload.revision,
                    ...(point.payload.chunk_type == null
                        ? {}
                        : { chunk_type: point.payload.chunk_type }),
                    ...(point.payload.user_ids == null
                        ? {}
                        : {
                              user_ids: validateUserIds(point.payload.user_ids),
                          }),
                },
            })),
        })
    }

    async syncPoints(points: QdrantPoint[]): Promise<void> {
        if (points.length === 0) return
        // Atomic insert-only avoids erasing a dense vector written concurrently
        // between a point-existence read and a full upsert.
        await this.upsertPoints(points, 'insert_only')
        const payloadGroups = new Map<string, QdrantPoint[]>()
        for (const point of points) {
            const key = JSON.stringify(point.payload)
            payloadGroups.set(key, [...(payloadGroups.get(key) ?? []), point])
        }
        for (const groupedPoints of payloadGroups.values()) {
            const payload = groupedPoints[0].payload
            // Publish the revision before updating vectors. Older writers then
            // fail the revision filter rather than overwriting newer text.
            await this.setPayload(
                {
                    must: [
                        { has_id: groupedPoints.map((point) => point.id) },
                        { key: 'revision', range: { lte: payload.revision } },
                    ],
                },
                payload,
            )
            await this.write('PUT', '/points/vectors', {
                update_filter: {
                    must: [
                        { key: 'revision', match: { value: payload.revision } },
                    ],
                },
                points: groupedPoints.map((point) => ({
                    id: point.id,
                    vector: {
                        ...(point.dense != null
                            ? { [QDRANT_DENSE_VECTOR]: point.dense }
                            : {}),
                        [QDRANT_LEXICAL_VECTOR]: {
                            text: point.text,
                            model: 'qdrant/bm25',
                        },
                    },
                })),
            })
        }
    }

    async getExistingPointIds(ids: string[]): Promise<Set<string>> {
        if (ids.length === 0) return new Set()
        ids.forEach(validateId)
        const result = await this.request(
            'POST',
            `${this.collectionPath}/points`,
            { ids, with_payload: false, with_vector: false },
        )
        if (!Array.isArray(result)) {
            throw new Error('Invalid Qdrant point retrieval response')
        }
        return new Set(
            result.map((value) => {
                const point = record(value, 'retrieved point')
                if (typeof point.id !== 'string') {
                    throw new Error('Invalid Qdrant retrieved point ID')
                }
                validateId(point.id)
                return point.id
            }),
        )
    }

    async getDenseVectors(ids: string[]): Promise<Map<string, number[]>> {
        if (ids.length === 0) return new Map()
        ids.forEach(validateId)
        const result = await this.request(
            'POST',
            `${this.collectionPath}/points`,
            { ids, with_payload: false, with_vector: [QDRANT_DENSE_VECTOR] },
        )
        if (!Array.isArray(result)) {
            throw new Error('Invalid Qdrant point retrieval response')
        }
        const vectors = new Map<string, number[]>()
        for (const value of result) {
            const point = record(value, 'retrieved point')
            if (typeof point.id !== 'string') {
                throw new Error('Invalid Qdrant retrieved point ID')
            }
            validateId(point.id)
            if (point.vector == null) continue
            const dense = record(point.vector, 'retrieved vectors')[
                QDRANT_DENSE_VECTOR
            ]
            if (dense == null) continue
            if (
                !Array.isArray(dense) ||
                !dense.every((item) => typeof item === 'number')
            ) {
                throw new Error('Invalid Qdrant retrieved dense vector')
            }
            validateVector(dense)
            vectors.set(point.id, dense)
        }
        return vectors
    }

    async updateDenseVectors(
        updates: QdrantDenseVectorUpdate[],
    ): Promise<void> {
        if (updates.length === 0) return
        for (const update of updates) {
            validateId(update.id)
            validateVector(update.dense)
        }
        await this.write('PUT', '/points/vectors', {
            points: updates.map((update) => ({
                id: update.id,
                vector: { [QDRANT_DENSE_VECTOR]: update.dense },
            })),
        })
    }

    async deleteDenseVectors(ids: string[]): Promise<void> {
        if (ids.length === 0) return
        ids.forEach(validateId)
        await this.write('POST', '/points/vectors/delete', {
            points: ids,
            vector: [QDRANT_DENSE_VECTOR],
        })
    }

    async deleteContentPoints(
        contentId: string,
        keepPointIds: string[] = [],
        maxRevision?: number,
    ): Promise<void> {
        validateId(contentId)
        keepPointIds.forEach(validateId)
        await this.write('POST', '/points/delete', {
            filter: {
                must: [
                    { key: 'content_id', match: { value: contentId } },
                    ...(maxRevision === undefined
                        ? []
                        : [{ key: 'revision', range: { lte: maxRevision } }]),
                ],
                ...(keepPointIds.length
                    ? { must_not: [{ has_id: keepPointIds }] }
                    : {}),
            },
        })
    }

    async deletePoints(ids: string[]): Promise<void> {
        if (!ids.length) return
        ids.forEach(validateId)
        await this.write('POST', '/points/delete', { points: ids })
    }

    async setPayload(
        filter: QdrantFilter,
        payload: Partial<QdrantPayload>,
    ): Promise<void> {
        if (
            Object.keys(payload).some(
                (key) =>
                    ![
                        'content_id',
                        'revision',
                        'chunk_type',
                        'user_ids',
                    ].includes(key),
            )
        ) {
            throw new Error(
                'Qdrant payload must not contain relational metadata',
            )
        }
        const normalizedPayload: Partial<QdrantPayload> = { ...payload }
        if (payload.content_id !== undefined) {
            validateId(payload.content_id)
        }
        if (
            payload.revision !== undefined &&
            (!Number.isSafeInteger(payload.revision) || payload.revision < 0)
        ) {
            throw new Error(
                'Qdrant point revision must be a nonnegative safe integer',
            )
        }
        if (
            payload.chunk_type !== undefined &&
            typeof payload.chunk_type !== 'string'
        ) {
            throw new Error('Invalid Qdrant chunk type')
        }
        if (payload.user_ids !== undefined) {
            normalizedPayload.user_ids = validateUserIds(payload.user_ids)
        }
        await this.write('POST', '/points/payload', {
            filter,
            payload: normalizedPayload,
        })
    }

    /**
     * Updates payload fields for all points of one content entity without
     * touching or re-uploading dense or sparse vectors.
     */
    async setPayloadByContentId(
        contentId: string,
        payload: { user_ids: string[]; revision?: number },
        options?: { maxRevision?: number },
    ): Promise<void> {
        validateId(contentId)
        if (
            options?.maxRevision !== undefined &&
            (!Number.isSafeInteger(options.maxRevision) ||
                options.maxRevision < 0)
        ) {
            throw new Error(
                'Qdrant max revision must be a nonnegative safe integer',
            )
        }
        const normalizedUserIds = validateUserIds(payload.user_ids)
        await this.setPayload(
            {
                must: [
                    { key: 'content_id', match: { value: contentId } },
                    ...(options?.maxRevision === undefined
                        ? []
                        : [
                              {
                                  key: 'revision',
                                  range: { lte: options.maxRevision },
                              },
                          ]),
                ],
            },
            {
                user_ids: normalizedUserIds,
                ...(payload.revision === undefined
                    ? {}
                    : { revision: payload.revision }),
            },
        )
    }

    private buildSearchQueryRequest(
        query: QdrantSearchQuery,
    ): Record<string, unknown> {
        if (!Number.isSafeInteger(query.limit) || query.limit <= 0)
            throw new Error('Qdrant query limit must be positive')
        if (query.kind === 'dense') validateVector(query.vector)
        if (query.kind === 'lexical' && !query.text.trim())
            throw new Error('Qdrant lexical query must not be empty')
        if (
            query.scoreThreshold != null &&
            !Number.isFinite(query.scoreThreshold)
        )
            throw new Error('Invalid Qdrant score threshold')
        if (
            query.hnswEf != null &&
            (!Number.isSafeInteger(query.hnswEf) || query.hnswEf <= 0)
        )
            throw new Error('Invalid Qdrant HNSW search width')
        return {
            query:
                query.kind === 'dense'
                    ? query.vector
                    : { text: query.text, model: 'qdrant/bm25' },
            using:
                query.kind === 'dense'
                    ? QDRANT_DENSE_VECTOR
                    : QDRANT_LEXICAL_VECTOR,
            filter: query.filter,
            limit: query.limit,
            with_payload: ['content_id', 'revision', 'chunk_type'],
            with_vector: false,
            ...(query.scoreThreshold == null
                ? {}
                : { score_threshold: query.scoreThreshold }),
            ...(query.hnswEf == null
                ? {}
                : { params: { hnsw_ef: query.hnswEf } }),
        }
    }

    private parseSearchHit(value: unknown): QdrantSearchHit {
        const point = record(value, 'query point')
        const payload = record(point.payload, 'query payload')
        if (
            typeof point.id !== 'string' ||
            typeof point.score !== 'number' ||
            !Number.isFinite(point.score) ||
            typeof payload.content_id !== 'string' ||
            typeof payload.revision !== 'number' ||
            !Number.isSafeInteger(payload.revision)
        ) {
            throw new Error('Invalid Qdrant query point fields')
        }
        validateId(point.id)
        validateId(payload.content_id)
        return {
            id: point.id,
            score: point.score,
            payload: {
                content_id: payload.content_id,
                revision: payload.revision,
                ...(typeof payload.chunk_type === 'string'
                    ? { chunk_type: payload.chunk_type }
                    : {}),
            },
        }
    }

    async queryBatch(
        queries: QdrantSearchQuery[],
        options?: { signal?: AbortSignal },
    ): Promise<QdrantSearchHit[][]> {
        if (!queries.length) return []
        const searches = queries.map((query) =>
            this.buildSearchQueryRequest(query),
        )
        const results = await this.request(
            'POST',
            `${this.collectionPath}/points/query/batch`,
            { searches },
            false,
            options,
        )
        if (!Array.isArray(results) || results.length !== queries.length)
            throw new Error('Invalid Qdrant query batch response')
        return results.map((result) => {
            const { points } = record(result, 'query result')
            if (!Array.isArray(points))
                throw new Error('Invalid Qdrant query points')
            return points.map((value) => this.parseSearchHit(value))
        })
    }

    /**
     * Chunk ids and scores only. Reading point payloads is what makes Qdrant
     * reach the disk when its memory-mapped payload pages went cold.
     */
    async queryChunkScores(
        query: QdrantSearchQuery,
        options?: { signal?: AbortSignal },
    ): Promise<QdrantChunkScore[]> {
        const result = record(
            await this.request(
                'POST',
                `${this.collectionPath}/points/query`,
                { ...this.buildSearchQueryRequest(query), with_payload: false },
                false,
                options,
            ),
            'query result',
        )
        if (!Array.isArray(result.points))
            throw new Error('Invalid Qdrant query points')
        return result.points.map((value): QdrantChunkScore => {
            const point = record(value, 'query point')
            if (
                typeof point.id !== 'string' ||
                typeof point.score !== 'number' ||
                !Number.isFinite(point.score)
            )
                throw new Error('Invalid Qdrant query point fields')
            validateId(point.id)
            return { id: point.id, score: point.score }
        })
    }

    async queryGroups(
        query: QdrantGroupedSearchQuery,
        options?: { signal?: AbortSignal },
    ): Promise<QdrantSearchGroup[]> {
        if (query.groupBy !== 'content_id')
            throw new Error('Unsupported Qdrant group_by field')
        if (!Number.isSafeInteger(query.groupSize) || query.groupSize <= 0)
            throw new Error('Qdrant group size must be positive')
        const result = record(
            await this.request(
                'POST',
                `${this.collectionPath}/points/query/groups`,
                {
                    ...this.buildSearchQueryRequest(query),
                    group_by: query.groupBy,
                    group_size: query.groupSize,
                },
                false,
                options,
            ),
            'query groups result',
        )
        if (!Array.isArray(result.groups))
            throw new Error('Invalid Qdrant query groups response')
        return result.groups.map((value): QdrantSearchGroup => {
            const group = record(value, 'query group')
            if (typeof group.id !== 'string' || !Array.isArray(group.hits))
                throw new Error('Invalid Qdrant query group fields')
            validateId(group.id)
            return {
                id: group.id,
                hits: group.hits.map((hit) => this.parseSearchHit(hit)),
            }
        })
    }

    async queryGroupsBatch(
        queries: QdrantGroupedSearchQuery[],
        options?: { signal?: AbortSignal },
    ): Promise<QdrantSearchGroup[][]> {
        if (!queries.length) return []
        return Promise.all(
            queries.map((query) => this.queryGroups(query, options)),
        )
    }

    async getCollectionInfo(): Promise<QdrantCollectionInfo> {
        const info = record(
            await this.request('GET', this.collectionPath),
            'collection info',
        )
        if (typeof info.status !== 'string')
            throw new Error('Invalid Qdrant collection status')
        const storage = extractCollectionStorageInfo(info)
        return {
            status: info.status,
            optimizerStatus: info.optimizer_status,
            pointsCount:
                typeof info.points_count === 'number'
                    ? info.points_count
                    : null,
            indexedVectorsCount:
                typeof info.indexed_vectors_count === 'number'
                    ? info.indexed_vectors_count
                    : null,
            ...(storage ? { storage } : {}),
        }
    }

    async getMemoryMetrics(): Promise<Record<string, number>> {
        const response = await this.getMetrics()
        if (typeof response !== 'string')
            throw new Error('Invalid Qdrant metrics response')
        const metrics: Record<string, number> = {}
        for (const line of response.split('\n')) {
            const match =
                /^(memory_(?:active|allocated|resident)_bytes)\s+([\d.eE+-]+)$/.exec(
                    line,
                )
            if (match && Number.isFinite(Number(match[2])))
                metrics[match[1]] = Number(match[2])
        }
        return metrics
    }

    async getMetrics(): Promise<string> {
        const metrics = await this.request('GET', '/metrics', undefined, true)
        if (typeof metrics !== 'string')
            throw new Error('Invalid Qdrant metrics response')
        return metrics
    }

    async countPoints(filter?: QdrantFilter): Promise<number> {
        const result = record(
            await this.request('POST', `${this.collectionPath}/points/count`, {
                exact: true,
                ...(filter ? { filter } : {}),
            }),
            'count',
        )
        if (
            typeof result.count !== 'number' ||
            !Number.isSafeInteger(result.count) ||
            result.count < 0
        )
            throw new Error('Invalid Qdrant point count')
        return result.count
    }

    async createSnapshot(): Promise<QdrantSnapshot> {
        return snapshot(
            await this.request(
                'POST',
                `${this.collectionPath}/snapshots?wait=true`,
            ),
        )
    }

    async listSnapshots(): Promise<QdrantSnapshot[]> {
        const results = await this.request(
            'GET',
            `${this.collectionPath}/snapshots`,
        )
        if (!Array.isArray(results))
            throw new Error('Invalid Qdrant snapshot list')
        return results.map(snapshot)
    }

    async deleteSnapshot(name: string): Promise<void> {
        if (!/^[a-zA-Z0-9_.-]+$/.test(name) || name === '.' || name === '..')
            throw new Error('Invalid Qdrant snapshot name')
        const result = await this.request(
            'DELETE',
            `${this.collectionPath}/snapshots/${encodeURIComponent(name)}?wait=true`,
        )
        if (result !== true)
            throw new Error('Qdrant snapshot deletion was not completed')
    }

    async warmLibraryIndex(
        filter: QdrantFilter,
        signal: AbortSignal,
    ): Promise<void> {
        if (resolveQdrantMemoryModeProfile().mode !== 'tenant') return

        // Use an existing point as the query vector. Qdrant reads it locally
        // and scores the scoped neighborhood against its compressed vectors.
        const options = { signal, timeoutMs: 1_250 }
        const seed = record(
            await this.request(
                'POST',
                `${this.collectionPath}/points/scroll?timeout=1`,
                {
                    filter: {
                        must: [filter, { has_vector: QDRANT_DENSE_VECTOR }],
                    },
                    limit: 1,
                    with_payload: false,
                    with_vector: false,
                },
                false,
                options,
            ),
            'warm-up scroll',
        )
        if (!Array.isArray(seed.points))
            throw new Error('Invalid Qdrant warm-up points')
        if (!seed.points.length || signal.aborted) return
        const { id } = record(seed.points[0], 'warm-up point')
        if (typeof id !== 'string')
            throw new Error('Invalid Qdrant warm-up point ID')
        validateId(id)
        await this.request(
            'POST',
            `${this.collectionPath}/points/query?timeout=1`,
            {
                query: id,
                using: QDRANT_DENSE_VECTOR,
                filter,
                params: { hnsw_ef: 64, quantization: { rescore: false } },
                limit: 1,
                with_payload: false,
                with_vector: false,
            },
            false,
            options,
        )
    }

    async warmConnection(options?: {
        timeoutMs?: number
        signal?: AbortSignal
    }): Promise<void> {
        const timeoutMs = options?.timeoutMs ?? 2_500
        if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
            throw new Error('Qdrant warm-up timeout must be a positive integer')
        }
        await this.request('GET', '/readyz', undefined, true, {
            timeoutMs,
            signal: options?.signal,
        })
    }

    private async write(
        method: string,
        path: string,
        body: unknown,
    ): Promise<void> {
        const result = record(
            await this.request(
                method,
                `${this.collectionPath}${path}?wait=true&ordering=strong`,
                body,
            ),
            'write result',
        )
        if (result.status !== 'completed')
            throw new Error('Qdrant write was not completed')
    }

    private async request(
        method: string,
        path: string,
        body?: unknown,
        textResponse = false,
        options?: {
            timeoutMs?: number
            signal?: AbortSignal
        },
    ): Promise<unknown> {
        const timeoutMs = options?.timeoutMs ?? this.timeoutMs
        const controller = new AbortController()
        let timedOut = false
        const onParentAbort = () => controller.abort()
        if (options?.signal) {
            if (options.signal.aborted) {
                controller.abort()
            } else {
                options.signal.addEventListener('abort', onParentAbort, {
                    once: true,
                })
            }
        }
        const timeout = setTimeout(() => {
            timedOut = true
            controller.abort()
        }, timeoutMs)
        try {
            const response = await this.fetchFn(`${this.endpoint}${path}`, {
                method,
                headers: {
                    'api-key': this.config.apiKey,
                    'Content-Type': 'application/json',
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                signal: controller.signal,
                redirect: 'error',
            })
            // Remote errors may echo query text or credentials. Keep errors safe for worker logs.
            if (!response.ok)
                throw new Error(
                    `Qdrant ${method} request failed with HTTP ${response.status}`,
                )
            if (textResponse) return await response.text()
            const envelope = record(await response.json(), 'response envelope')
            if (envelope.status !== 'ok' || !('result' in envelope))
                throw new Error('Qdrant returned an unsuccessful response')
            return envelope.result
        } catch (error) {
            if (timedOut)
                throw new Error(`Qdrant request timed out after ${timeoutMs}ms`)
            throw error
        } finally {
            clearTimeout(timeout)
            options?.signal?.removeEventListener('abort', onParentAbort)
        }
    }
}
