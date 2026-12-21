/// <reference lib="deno.ns" />
import {
    createFunctionHandler,
    getServiceRoleKey,
    type WrapperDeps,
} from '../_shared/wrapper.ts'
import { v5, validate as isUuid } from 'jsr:@std/uuid'
import { parseHTML } from 'linkedom'
import {
    type FirestoreClientLike,
    FirestoreOverrideClient,
    FirestoreRestClient,
    getServiceAccountFromEnv,
    type StorageClientLike,
    StorageOverrideClient,
    StorageRestClient,
} from './firestore-client.ts'
import type {
    MigrateInput,
    MigrationPhase,
    MigrationProgressResponse,
    MigrationSourceKind,
    MigrationSourceOverride,
    MigrationExecutionState,
    MigrationState,
    MigrationWarning,
} from './types.ts'

import {
    compileAnnotationWithReferences,
    extractMemexReferenceContentIdsFromTiptapJSON,
} from '../../../common/src/features/annotations/util/compile-annotation-with-references.ts'
import { UUID_NAMESPACE } from '../../../common/src/features/ids/uuid-namespace.ts'
import { indexContent } from '../_shared/vendored/server-src/features/search/logic/index-content.ts'
import { ContentEntity } from '../_shared/vendored/common/features/page-interactions/types.ts'

const MIGRATION_SETTINGS_KEY = 'firestoreMigrationV1'
const MIGRATION_EXECUTION_KEY = 'firestoreMigrationV1Execution'
const DEFAULT_CHUNK_SIZE = 10
const MAX_CHUNK_SIZE = 100
const IN_QUERY_CHUNK_SIZE = 200
const INDEXING_STEP_LIMIT = 100
const INDEXING_ENTITY_TIMEOUT_MS = 45_000
const EXECUTION_LOCK_TTL_MS = 120_000
const TEXT_ENCODER = new TextEncoder()
const DELTA_SINCE_FALLBACK_ISO = '1970-01-01T00:00:00.000Z'
const MIGRATION_WORKER_HEADER = 'x-memex-migration-worker-token'
const MIGRATION_WORKER_USER_HEADER = 'x-memex-migration-user-id'
const DEFAULT_LEGACY_IMAGE_WORKER_URL =
    'https://cloudfare-memex.memex.workers.dev'
const YOUTUBE_SHARED_TRANSCRIPT_COLLECTION_NAMES = [
    'youtubeTranscriptsAndSummaries',
    'YouTubetranscriptsandsummaries',
]

const EXTERNAL_CONTENT_TYPES = new Set([
    'youtube',
    'twitter',
    'reddit',
    'linkedin',
])
const DETERMINISTIC_USER_OWNED_CONTENT_TYPES = new Set(['web'])

function isLocalApiEnv(requestUrl?: string): boolean {
    const url =
        requestUrl ??
        Deno.env.get('MEMEX_API_URL') ??
        Deno.env.get('LOCAL_MEMEX_URL') ??
        ''
    return (
        url.includes('127.0.0.1') ||
        url.includes('localhost') ||
        url.includes(':54321')
    )
}

function isMigrationWorkerRequest(request: Request): boolean {
    const expected = getServiceRoleKey().trim()
    const actual = request.headers.get(MIGRATION_WORKER_HEADER)?.trim() ?? ''
    if (!expected || expected.length !== actual.length) {
        return false
    }

    let difference = 0
    for (let index = 0; index < expected.length; index += 1) {
        difference |= expected.charCodeAt(index) ^ actual.charCodeAt(index)
    }
    return difference === 0
}

function assertSourceOverrideAllowed(request: Request): void {
    if (isLocalApiEnv(request.url)) {
        return
    }

    const expectedKey = Deno.env.get('MIGRATION_SOURCE_OVERRIDE_KEY')
    const suppliedKey = request.headers.get('x-memex-migration-source-key')
    if (expectedKey && suppliedKey === expectedKey) {
        return
    }

    throw new Error(
        'sourceOverride is disabled for this deployment. Configure MIGRATION_SOURCE_OVERRIDE_KEY and provide x-memex-migration-source-key from the operator wrapper.',
    )
}

function createFirestoreClient(
    legacyFirebaseUid: string,
    sourceOverride?: MigrationSourceOverride,
): FirestoreClientLike {
    if (sourceOverride) {
        return new FirestoreOverrideClient(legacyFirebaseUid, sourceOverride)
    }
    const serviceAccount = getServiceAccountFromEnv()
    return new FirestoreRestClient(serviceAccount)
}

function createStorageClient(
    legacyFirebaseUid: string,
    sourceOverride?: MigrationSourceOverride,
): StorageClientLike {
    if (sourceOverride) {
        return new StorageOverrideClient(legacyFirebaseUid)
    }
    const serviceAccount = getServiceAccountFromEnv()
    return new StorageRestClient(serviceAccount)
}

function toIso(value: unknown, fallback?: string): string {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return new Date(value).toISOString()
    }
    if (typeof value === 'string') {
        const asNumber = Number(value)
        if (
            !Number.isNaN(asNumber) &&
            Number.isFinite(asNumber) &&
            value.trim() !== ''
        ) {
            return new Date(asNumber).toISOString()
        }
        const parsed = Date.parse(value)
        if (!Number.isNaN(parsed)) {
            return new Date(parsed).toISOString()
        }
    }
    if (fallback) {
        const parsed = Date.parse(fallback)
        if (!Number.isNaN(parsed)) {
            return new Date(parsed).toISOString()
        }
    }
    return new Date().toISOString()
}

function toEpochMs(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const asNumber = Number(value)
        if (!Number.isNaN(asNumber) && Number.isFinite(asNumber)) {
            return asNumber
        }
        const parsed = Date.parse(value)
        if (!Number.isNaN(parsed)) {
            return parsed
        }
    }
    return null
}

function parseIsoBoundary(
    value: unknown,
    fieldName: string,
): string | undefined {
    if (typeof value !== 'string' || value.trim() === '') {
        return undefined
    }
    const parsed = Date.parse(value)
    if (Number.isNaN(parsed)) {
        throw new Error(`${fieldName} must be a valid ISO timestamp`)
    }
    return new Date(parsed).toISOString()
}

function getDocTimestampMs(doc: {
    data: Record<string, unknown>
    updateTime?: string
    createTime?: string
}): number {
    const fromPayloadUpdated = toEpochMs(
        doc.data.updatedAt ?? doc.data.updated_at,
    )
    if (fromPayloadUpdated != null) {
        return fromPayloadUpdated
    }
    const fromPayloadCreated = toEpochMs(
        doc.data.createdAt ?? doc.data.created_at,
    )
    if (fromPayloadCreated != null) {
        return fromPayloadCreated
    }
    const fromFirestoreUpdate = toEpochMs(doc.updateTime)
    if (fromFirestoreUpdate != null) {
        return fromFirestoreUpdate
    }
    const fromFirestoreCreate = toEpochMs(doc.createTime)
    if (fromFirestoreCreate != null) {
        return fromFirestoreCreate
    }
    return Date.now()
}

function shouldIncludeDocByWindow(
    state: MigrationState,
    doc: {
        data: Record<string, unknown>
        updateTime?: string
        createTime?: string
    },
): boolean {
    const ts = getDocTimestampMs(doc)
    const cutoffMs = state.cutoffAt ? Date.parse(state.cutoffAt) : null
    const sinceMs = state.since ? Date.parse(state.since) : null

    if (state.mode === 'delta') {
        if (sinceMs != null && !Number.isNaN(sinceMs) && ts <= sinceMs) {
            return false
        }
        if (cutoffMs != null && !Number.isNaN(cutoffMs) && ts > cutoffMs) {
            return false
        }
        return true
    }

    if (cutoffMs != null && !Number.isNaN(cutoffMs) && ts > cutoffMs) {
        return false
    }
    return true
}

function shouldIncludeByTimestampMs(
    state: MigrationState,
    timestampMs: number | null,
): boolean {
    if (timestampMs == null || Number.isNaN(timestampMs)) {
        return true
    }
    const cutoffMs = state.cutoffAt ? Date.parse(state.cutoffAt) : null
    const sinceMs = state.since ? Date.parse(state.since) : null

    if (state.mode === 'delta') {
        if (
            sinceMs != null &&
            !Number.isNaN(sinceMs) &&
            timestampMs <= sinceMs
        ) {
            return false
        }
        if (
            cutoffMs != null &&
            !Number.isNaN(cutoffMs) &&
            timestampMs > cutoffMs
        ) {
            return false
        }
        return true
    }

    if (cutoffMs != null && !Number.isNaN(cutoffMs) && timestampMs > cutoffMs) {
        return false
    }
    return true
}

const uuidV5 = async (name: string): Promise<string> =>
    await v5.generate(UUID_NAMESPACE, TEXT_ENCODER.encode(name))

const mapContentIdDeterministic = async (
    userId: string,
    legacyId: string,
): Promise<string> =>
    isUuid(legacyId)
        ? legacyId.toLowerCase()
        : uuidV5(`${userId}:content:${legacyId}`)

const mapLegacyImageIdDeterministic = async (
    userId: string,
    legacyId: string,
): Promise<string> =>
    mapContentIdDeterministic(
        userId,
        parseLegacyImageIdentifier(legacyId).legacyId,
    )

const mapContentIdByTypeDeterministic = async (
    userId: string,
    legacyId: string,
    type: string,
): Promise<string> =>
    type === 'image'
        ? mapLegacyImageIdDeterministic(userId, legacyId)
        : EXTERNAL_CONTENT_TYPES.has(type)
          ? uuidV5(`shared-content:${legacyId}`)
          : DETERMINISTIC_USER_OWNED_CONTENT_TYPES.has(type)
            ? uuidV5(`${userId}:${legacyId}`)
            : mapContentIdDeterministic(userId, legacyId)

const mapLibraryIdDeterministic = async (
    userId: string,
    legacyIdOrContentId: string,
): Promise<string> => {
    const mappedContentId = await mapContentIdDeterministic(
        userId,
        legacyIdOrContentId,
    )
    return uuidV5(`${userId}:${mappedContentId}`)
}

const mapLibraryIdByTypeDeterministic = async (
    userId: string,
    legacyId: string,
    type: string,
): Promise<string> => {
    if (type === 'image') {
        return mapLegacyImageIdDeterministic(userId, legacyId)
    }
    const mappedContentId = await mapContentIdByTypeDeterministic(
        userId,
        legacyId,
        type,
    )
    return uuidV5(`${userId}:${mappedContentId}`)
}

const mapTagIdDeterministic = async (
    userId: string,
    legacyId: string,
): Promise<string> =>
    isUuid(legacyId)
        ? legacyId.toLowerCase()
        : uuidV5(`${userId}:tag:${legacyId}`)

const mapFolderIdDeterministic = async (
    userId: string,
    legacyId: string,
): Promise<string> =>
    isUuid(legacyId)
        ? legacyId.toLowerCase()
        : uuidV5(`${userId}:folder:${legacyId}`)

const mapPromptTemplateIdDeterministic = async (
    userId: string,
    legacyId: string,
): Promise<string> =>
    isUuid(legacyId)
        ? legacyId.toLowerCase()
        : uuidV5(`${userId}:prompt:${legacyId}`)

function camelToSnakeKey(key: string): string {
    return key.replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
}

function mapObjectKeysToSnake(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(mapObjectKeysToSnake)
    }
    if (value && typeof value === 'object') {
        const input = value as Record<string, unknown>
        const output: Record<string, unknown> = {}
        for (const [key, child] of Object.entries(input)) {
            output[camelToSnakeKey(key)] = mapObjectKeysToSnake(child)
        }
        return output
    }
    return value
}

function cleanObject(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(cleanObject).filter((item) => item !== undefined)
    }
    if (value && typeof value === 'object') {
        const output: Record<string, unknown> = {}
        for (const [key, child] of Object.entries(
            value as Record<string, unknown>,
        )) {
            const cleaned = cleanObject(child)
            if (cleaned !== undefined) {
                output[key] = cleaned
            }
        }
        return output
    }
    if (value === undefined) {
        return undefined
    }
    return value
}

function normalizeContentType(raw: unknown): string {
    if (typeof raw !== 'string' || raw.trim() === '') {
        return 'web'
    }
    return raw
}

function normalizeLegacyIdForType(legacyId: string, type: string): string {
    const normalizedLegacyId = legacyId.trim()
    if (type === 'image') {
        return parseLegacyImageIdentifier(normalizedLegacyId).legacyId
    }
    return normalizedLegacyId
}

type LocalizedTranscriptSegment = {
    text: string
    offset: string | number
    duration: number
}

function normalizeLanguageKeyForMetadata(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null
    }
    const normalized = value.trim().toLowerCase()
    return normalized.length > 0 ? normalized : null
}

function toFiniteNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) {
            return parsed
        }
    }
    return null
}

function normalizeTranscriptSegmentsForMetadata(
    value: unknown,
): LocalizedTranscriptSegment[] | null {
    if (typeof value === 'string' && value.trim().length > 0) {
        return [{ text: value, offset: 0, duration: 0 }]
    }

    if (!Array.isArray(value)) {
        return null
    }

    const out: LocalizedTranscriptSegment[] = []
    for (const item of value) {
        if (!item || typeof item !== 'object') {
            continue
        }
        const segment = item as Record<string, unknown>
        if (
            typeof segment.text !== 'string' ||
            segment.text.trim().length === 0
        ) {
            continue
        }
        const offset = toFiniteNumber(segment.offset ?? segment.start) ?? 0
        const duration = toFiniteNumber(segment.duration) ?? 0
        out.push({
            text: segment.text,
            offset,
            duration,
        })
    }

    return out.length > 0 ? out : null
}

function extractTranscriptSegmentsForMetadata(
    value: unknown,
): LocalizedTranscriptSegment[] | null {
    const direct = normalizeTranscriptSegmentsForMetadata(value)
    if (direct) {
        return direct
    }

    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const record = value as Record<string, unknown>
    return normalizeTranscriptSegmentsForMetadata(
        record.transcript ?? record.segments,
    )
}

function normalizeLocalizedTranscriptMapForMetadata(
    value: unknown,
    defaultLanguage = 'en',
): Record<string, LocalizedTranscriptSegment[]> {
    const normalizedDefaultLanguage =
        normalizeLanguageKeyForMetadata(defaultLanguage) ?? 'en'
    const scalarTranscript = normalizeTranscriptSegmentsForMetadata(value)
    if (scalarTranscript) {
        return { [normalizedDefaultLanguage]: scalarTranscript }
    }

    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {}
    }

    const out: Record<string, LocalizedTranscriptSegment[]> = {}
    for (const [language, raw] of Object.entries(
        value as Record<string, unknown>,
    )) {
        const normalizedLanguage = normalizeLanguageKeyForMetadata(language)
        if (!normalizedLanguage) {
            continue
        }
        const segments = extractTranscriptSegmentsForMetadata(raw)
        if (!segments) {
            continue
        }
        out[normalizedLanguage] = segments
    }
    return out
}

function normalizeLocalizedSummaryMapForMetadata(
    value: unknown,
    defaultLanguage = 'en',
): Record<string, string> {
    const normalizedDefaultLanguage =
        normalizeLanguageKeyForMetadata(defaultLanguage) ?? 'en'
    if (typeof value === 'string') {
        return value.trim().length > 0
            ? { [normalizedDefaultLanguage]: value }
            : {}
    }

    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {}
    }

    const out: Record<string, string> = {}
    for (const [language, raw] of Object.entries(
        value as Record<string, unknown>,
    )) {
        const normalizedLanguage = normalizeLanguageKeyForMetadata(language)
        if (
            !normalizedLanguage ||
            typeof raw !== 'string' ||
            raw.trim().length === 0
        ) {
            continue
        }
        out[normalizedLanguage] = raw
    }
    return out
}

function serializeErrorForState(error: unknown): string {
    if (error instanceof Error) {
        if (error.message && error.message.trim()) {
            return error.message
        }
        return error.name || 'Unknown error'
    }

    if (typeof error === 'string') {
        return error
    }

    if (error && typeof error === 'object') {
        const seen = new WeakSet<object>()
        try {
            return JSON.stringify(error, (_key, value) => {
                if (typeof value === 'object' && value !== null) {
                    if (seen.has(value)) {
                        return '[Circular]'
                    }
                    seen.add(value)
                }
                return value
            })
        } catch {
            return Object.prototype.toString.call(error)
        }
    }

    return String(error)
}

function isStorageBucketMissingError(error: unknown): boolean {
    const message = serializeErrorForState(error).toLowerCase()
    return (
        message.includes('storage api error (404)') &&
        message.includes('bucket') &&
        message.includes('does not exist')
    )
}

function normalizeContentMetadata(
    rawData: Record<string, unknown>,
): Record<string, unknown> {
    const mapped = mapObjectKeysToSnake(rawData) as Record<string, unknown>

    delete mapped.id
    delete mapped.type
    delete mapped.created_at
    delete mapped.updated_at
    delete mapped.tag_ids
    delete mapped.reference_content_ids
    delete mapped.selectors
    delete mapped.highlight_text
    delete mapped.comment

    if (mapped.full_url != null && mapped.url == null) {
        mapped.url = mapped.full_url
    }
    if (mapped.full_html != null && mapped.html == null) {
        mapped.html = mapped.full_html
    }

    return cleanObject(mapped) as Record<string, unknown>
}

type ProseMirrorNode = Record<string, unknown>

type LegacyHtmlNode = {
    nodeType: number
    nodeName: string
    textContent: string | null
    childNodes: ArrayLike<LegacyHtmlNode>
    getAttribute?: (name: string) => string | null
}

type LegacyHtmlToken =
    | { kind: 'node'; node: ProseMirrorNode }
    | { kind: 'image'; legacyId: string }

type NormalizedAnnotationContent = {
    content: Record<string, unknown>
    legacyInlineImageIds: string[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function normalizeLegacyInlineImageId(candidate: unknown): string | null {
    const raw = normalizeLegacyReferenceId(candidate)
    if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) {
        return null
    }

    try {
        const url = new URL(raw)
        const queryId = url.searchParams.get('id')
        if (queryId) {
            return normalizeLegacyInlineImageId(queryId)
        }
        if (!url.pathname.includes('/user_images/')) {
            return null
        }
        return normalizeLegacyInlineImageId(
            url.pathname.split('/').filter(Boolean).pop(),
        )
    } catch {
        if (raw.includes('/') || raw.includes('\\')) {
            return null
        }
        const { legacyId } = parseLegacyImageIdentifier(raw)
        return /^[A-Za-z0-9_-]{1,50}$/.test(legacyId) ? legacyId : null
    }
}

function getLegacyInlineImageIdFromAttrs(
    attrs: Record<string, unknown>,
): string | null {
    const remoteId =
        attrs.remoteid ?? attrs.remoteId ?? attrs.remote_id ?? attrs['data-id']
    const normalizedRemoteId = normalizeLegacyInlineImageId(remoteId)
    if (normalizedRemoteId) {
        return normalizedRemoteId
    }

    const src = normalizeLegacyReferenceId(attrs.src)
    if (!src) {
        return null
    }
    if (/^[A-Za-z0-9_-]{1,50}$/.test(src)) {
        return src
    }
    return /^https?:\/\//i.test(src) ? normalizeLegacyInlineImageId(src) : null
}

function getLegacyInlineImageIdFromNode(
    node: Record<string, unknown>,
): string | null {
    if (node.type !== 'image') {
        return null
    }
    const attrs = asRecord(node.attrs)
    return attrs ? getLegacyInlineImageIdFromAttrs(attrs) : null
}

function createLegacyImageReferenceNode(legacyId: string): ProseMirrorNode {
    return {
        type: 'memex-reference',
        attrs: { imageId: legacyId },
    }
}

function liftLegacyImageNodes(
    value: unknown,
    legacyImageIds: Set<string>,
): unknown {
    if (Array.isArray(value)) {
        return value.flatMap((child) => {
            const childRecord = asRecord(child)
            if (
                childRecord?.type === 'paragraph' &&
                Array.isArray(childRecord.content)
            ) {
                const blocks: ProseMirrorNode[] = []
                let inlineContent: unknown[] = []
                let foundLegacyImage = false
                const flushInlineContent = () => {
                    if (inlineContent.length === 0) {
                        return
                    }
                    blocks.push({
                        ...childRecord,
                        content: liftLegacyImageNodes(
                            inlineContent,
                            legacyImageIds,
                        ),
                    })
                    inlineContent = []
                }

                for (const paragraphChild of childRecord.content) {
                    const paragraphChildRecord = asRecord(paragraphChild)
                    const paragraphImageId = paragraphChildRecord
                        ? getLegacyInlineImageIdFromNode(paragraphChildRecord)
                        : null
                    if (!paragraphImageId) {
                        inlineContent.push(paragraphChild)
                        continue
                    }

                    foundLegacyImage = true
                    legacyImageIds.add(paragraphImageId)
                    flushInlineContent()
                    blocks.push(
                        createLegacyImageReferenceNode(paragraphImageId),
                    )
                }
                flushInlineContent()
                if (foundLegacyImage) {
                    return blocks
                }
            }
            const legacyId = childRecord
                ? getLegacyInlineImageIdFromNode(childRecord)
                : null
            if (legacyId) {
                legacyImageIds.add(legacyId)
                return [createLegacyImageReferenceNode(legacyId)]
            }
            return [liftLegacyImageNodes(child, legacyImageIds)]
        })
    }

    const source = asRecord(value)
    if (!source) {
        return value
    }

    const legacyId = getLegacyInlineImageIdFromNode(source)
    if (legacyId) {
        legacyImageIds.add(legacyId)
        return createLegacyImageReferenceNode(legacyId)
    }

    const output: Record<string, unknown> = { ...source }
    if (Array.isArray(source.content)) {
        output.content = liftLegacyImageNodes(source.content, legacyImageIds)
    }
    return output
}

function htmlNodeChildren(node: LegacyHtmlNode): LegacyHtmlNode[] {
    return Array.from(node.childNodes ?? [])
}

function getLegacyInlineImageIdFromHtmlNode(
    node: LegacyHtmlNode,
): string | null {
    if (node.nodeName.toLowerCase() !== 'img' || !node.getAttribute) {
        return null
    }
    return getLegacyInlineImageIdFromAttrs({
        remoteid: node.getAttribute('remoteid'),
        remoteId: node.getAttribute('remoteId'),
        remote_id: node.getAttribute('remote_id'),
        src: node.getAttribute('src'),
    })
}

function withHtmlMark(
    node: LegacyHtmlNode,
    marks: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
    const tag = node.nodeName.toLowerCase()
    if (tag === 'strong' || tag === 'b') {
        return [...marks, { type: 'bold' }]
    }
    if (tag === 'em' || tag === 'i') {
        return [...marks, { type: 'italic' }]
    }
    if (tag === 's' || tag === 'strike' || tag === 'del') {
        return [...marks, { type: 'strike' }]
    }
    if (tag === 'code') {
        return [...marks, { type: 'code' }]
    }
    if (tag === 'a' && node.getAttribute) {
        const href = node.getAttribute('href')
        if (href) {
            return [...marks, { type: 'link', attrs: { href } }]
        }
    }
    return marks
}

function legacyHtmlInlineTokens(
    nodes: LegacyHtmlNode[],
    legacyImageIds: Set<string>,
    marks: Array<Record<string, unknown>> = [],
): LegacyHtmlToken[] {
    const tokens: LegacyHtmlToken[] = []
    for (const node of nodes) {
        if (node.nodeType === 3) {
            const text = node.textContent ?? ''
            if (text.length > 0) {
                tokens.push({
                    kind: 'node',
                    node: {
                        type: 'text',
                        text,
                        ...(marks.length > 0 ? { marks } : {}),
                    },
                })
            }
            continue
        }

        const legacyId = getLegacyInlineImageIdFromHtmlNode(node)
        if (legacyId) {
            legacyImageIds.add(legacyId)
            tokens.push({ kind: 'image', legacyId })
            continue
        }

        if (node.nodeName.toLowerCase() === 'br') {
            tokens.push({ kind: 'node', node: { type: 'hardBreak' } })
            continue
        }

        tokens.push(
            ...legacyHtmlInlineTokens(
                htmlNodeChildren(node),
                legacyImageIds,
                withHtmlMark(node, marks),
            ),
        )
    }
    return tokens
}

function legacyHtmlTokensToBlocks(
    tokens: LegacyHtmlToken[],
    paragraphType: 'paragraph' | 'heading' = 'paragraph',
    paragraphAttrs?: Record<string, unknown>,
): ProseMirrorNode[] {
    const blocks: ProseMirrorNode[] = []
    let inlineContent: ProseMirrorNode[] = []
    const flushText = () => {
        if (inlineContent.length === 0) {
            return
        }
        blocks.push({
            type: paragraphType,
            ...(paragraphAttrs ? { attrs: paragraphAttrs } : {}),
            content: inlineContent,
        })
        inlineContent = []
    }

    for (const token of tokens) {
        if (token.kind === 'image') {
            flushText()
            blocks.push(createLegacyImageReferenceNode(token.legacyId))
        } else {
            inlineContent.push(token.node)
        }
    }
    flushText()
    return blocks
}

function legacyHtmlNodesToBlocks(
    nodes: LegacyHtmlNode[],
    legacyImageIds: Set<string>,
): ProseMirrorNode[] {
    const blocks: ProseMirrorNode[] = []
    for (const node of nodes) {
        if (node.nodeType === 3 && !(node.textContent ?? '').trim()) {
            continue
        }

        const tag = node.nodeName.toLowerCase()
        if (tag === 'blockquote') {
            const content = legacyHtmlNodesToBlocks(
                htmlNodeChildren(node),
                legacyImageIds,
            )
            if (content.length > 0) {
                blocks.push({ type: 'blockquote', content })
            }
            continue
        }
        if (tag === 'ul' || tag === 'ol') {
            const items = htmlNodeChildren(node)
                .filter((child) => child.nodeName.toLowerCase() === 'li')
                .map((child) => ({
                    type: 'listItem',
                    content: legacyHtmlNodesToBlocks(
                        htmlNodeChildren(child),
                        legacyImageIds,
                    ),
                }))
            if (items.length > 0) {
                blocks.push({
                    type: tag === 'ul' ? 'bulletList' : 'orderedList',
                    content: items,
                })
            }
            continue
        }
        if (tag === 'pre') {
            const text = node.textContent ?? ''
            blocks.push({
                type: 'codeBlock',
                content: text ? [{ type: 'text', text }] : [],
            })
            continue
        }

        const headingMatch = /^h([1-6])$/.exec(tag)
        const tokens = legacyHtmlInlineTokens(
            htmlNodeChildren(node).length > 0 ? htmlNodeChildren(node) : [node],
            legacyImageIds,
        )
        blocks.push(
            ...legacyHtmlTokensToBlocks(
                tokens,
                headingMatch ? 'heading' : 'paragraph',
                headingMatch
                    ? { level: Math.min(Number(headingMatch[1]), 2) }
                    : undefined,
            ),
        )
    }
    return blocks
}

function normalizeAnnotationContentForMigration(
    rawContent: unknown,
    legacyComment?: unknown,
): NormalizedAnnotationContent {
    const legacyImageIds = new Set<string>()
    const source = asRecord(rawContent)
    const normalizedLegacyComment =
        typeof legacyComment === 'string' && legacyComment.trim() !== ''
            ? legacyComment
            : null
    const hasLegacyComment = normalizedLegacyComment != null
    if (
        source &&
        Array.isArray(source.content) &&
        (source.content.length > 0 || !hasLegacyComment)
    ) {
        return {
            content: liftLegacyImageNodes(
                {
                    ...source,
                    type:
                        typeof source.type === 'string' &&
                        source.type.trim() !== ''
                            ? source.type
                            : 'doc',
                },
                legacyImageIds,
            ) as Record<string, unknown>,
            legacyInlineImageIds: [...legacyImageIds],
        }
    }

    const legacyHtml =
        typeof rawContent === 'string' && rawContent.trim() !== ''
            ? rawContent
            : normalizedLegacyComment
    if (legacyHtml) {
        const { document } = parseHTML(
            `<html><body>${legacyHtml}</body></html>`,
        ) as unknown as { document: { body: LegacyHtmlNode } }
        const blocks = legacyHtmlNodesToBlocks(
            htmlNodeChildren(document.body),
            legacyImageIds,
        )
        return {
            content: { type: 'doc', content: blocks },
            legacyInlineImageIds: [...legacyImageIds],
        }
    }

    return {
        content: { type: 'doc', content: [] },
        legacyInlineImageIds: [],
    }
}

async function rewriteProseMirrorReferenceIds(input: {
    value: unknown
    userId: string
    resolveLibraryId?: (
        legacyId: string,
    ) => Promise<string | null> | string | null
    unresolvedReferenceIdPolicy?:
        | 'map-deterministic-library-id'
        | 'keep-legacy-id'
}): Promise<unknown> {
    const {
        value,
        userId,
        resolveLibraryId,
        unresolvedReferenceIdPolicy = 'map-deterministic-library-id',
    } = input
    if (Array.isArray(value)) {
        return Promise.all(
            value.map((item) =>
                rewriteProseMirrorReferenceIds({
                    value: item,
                    userId,
                    resolveLibraryId,
                    unresolvedReferenceIdPolicy,
                }),
            ),
        )
    }
    if (value && typeof value === 'object') {
        const source = value as Record<string, unknown>
        const output: Record<string, unknown> = {}
        const pickReferenceId = (
            candidate: unknown,
            options?: { imageId?: boolean },
        ): string | null => {
            if (options?.imageId) {
                return normalizeLegacyImageReferenceId(candidate)
            }
            return normalizeLegacyReferenceId(candidate)
        }
        const selectedImageReferenceId =
            pickReferenceId(source.imageId, { imageId: true }) ??
            pickReferenceId(source.image_id, { imageId: true })
        const selectedReferenceId =
            pickReferenceId(source.selectorId) ??
            pickReferenceId(source.selector_id) ??
            selectedImageReferenceId ??
            pickReferenceId(source.contentId) ??
            pickReferenceId(source.content_id)
        if (selectedReferenceId) {
            if (selectedImageReferenceId) {
                const resolvedLibraryId = resolveLibraryId
                    ? await resolveLibraryId(selectedImageReferenceId)
                    : null
                output.contentId =
                    resolvedLibraryId ??
                    (await mapLegacyImageIdDeterministic(
                        userId,
                        selectedImageReferenceId,
                    ))
            } else if (unresolvedReferenceIdPolicy === 'keep-legacy-id') {
                const resolvedLibraryId = resolveLibraryId
                    ? await resolveLibraryId(selectedReferenceId)
                    : null
                output.contentId = resolvedLibraryId ?? selectedReferenceId
            } else {
                const resolvedLibraryId = resolveLibraryId
                    ? await resolveLibraryId(selectedReferenceId)
                    : null
                output.contentId =
                    resolvedLibraryId ??
                    (await mapLibraryIdDeterministic(
                        userId,
                        selectedReferenceId,
                    ))
            }
        }
        for (const [key, child] of Object.entries(source)) {
            if (
                key === 'contentId' ||
                key === 'content_id' ||
                key === 'selectorId' ||
                key === 'selector_id' ||
                key === 'imageId' ||
                key === 'image_id'
            ) {
                continue
            }
            if (
                (key === 'tagId' || key === 'tag_id') &&
                typeof child === 'string' &&
                child.trim() !== '' &&
                child !== 'null'
            ) {
                output[key] = await mapTagIdDeterministic(userId, child)
                continue
            }
            output[key] = await rewriteProseMirrorReferenceIds({
                value: child,
                userId,
                resolveLibraryId,
                unresolvedReferenceIdPolicy,
            })
        }
        return output
    }
    return value
}

function normalizeContentSourceMetadata(
    rawData: Record<string, unknown>,
): Record<string, unknown> {
    const mapped = mapObjectKeysToSnake(rawData) as Record<string, unknown>
    delete mapped.id
    delete mapped.created_at
    delete mapped.updated_at
    delete mapped.content_id
    delete mapped.type

    if (mapped.full_html != null && mapped.html == null) {
        mapped.html = mapped.full_html
    }

    return cleanObject(mapped) as Record<string, unknown>
}

async function maybeGetAuthUserEmail(
    deps: WrapperDeps,
    userId: string,
): Promise<string | null> {
    const { user, error } = await deps.services.authAdmin.getUserById(userId)
    if (error) throw error
    return user?.email ?? null
}

function getChunkSize(input: MigrateInput): number {
    const raw = Number(input.maxDocsPerStep ?? DEFAULT_CHUNK_SIZE)
    if (!Number.isFinite(raw)) return DEFAULT_CHUNK_SIZE
    return Math.max(1, Math.min(Math.floor(raw), MAX_CHUNK_SIZE))
}

function resolveMigrationSourceKind(input: MigrateInput): MigrationSourceKind {
    const inferredSource = input.sourceOverride
        ? 'local-source-override'
        : 'firebase-production'
    const source = input.source ?? inferredSource

    if (source === 'local-source-override' && !input.sourceOverride) {
        throw new Error(
            'source="local-source-override" requires sourceOverride data from the operator wrapper.',
        )
    }
    if (source === 'firebase-production' && input.sourceOverride) {
        throw new Error(
            'sourceOverride cannot be used with source="firebase-production".',
        )
    }
    return source
}

function createEmptyCounts(): Record<string, number> {
    return {
        user_profiles: 0,
        content_entities: 0,
        user_content_entities: 0,
        user_content_entity_tags: 0,
        user_content_entity_references: 0,
        user_tags: 0,
        user_folders: 0,
        user_prompt_templates: 0,
        assets: 0,
        indexed_entities: 0,
    }
}

function createInitialState(input: {
    legacyFirebaseUid: string
    source: MigrationSourceKind
    targetContentEntityId?: string
    dryRun: boolean
    skipIndexing: boolean
    skipEmbeddings: boolean
    mode: 'full' | 'delta'
    cutoffAt?: string
    since?: string
}): MigrationState {
    const now = new Date().toISOString()
    return {
        version: 1,
        status: 'running',
        phase: 'profile',
        legacyFirebaseUid: input.legacyFirebaseUid,
        source: input.source,
        targetContentEntityId: input.targetContentEntityId,
        dryRun: input.dryRun,
        skipIndexing: input.skipIndexing,
        skipEmbeddings: input.skipEmbeddings,
        mode: input.mode,
        cutoffAt: input.cutoffAt,
        since: input.since,
        startedAt: now,
        updatedAt: now,
        cursors: {},
        migratedCounts: createEmptyCounts(),
        firestoreCounts: {
            contentEntities: 0,
            contentSourceEntities: 0,
            tags: 0,
            tagFolders: 0,
            aiChatThreads: 0,
            promptTemplates: 0,
            assets: 0,
            entitlements: 0,
        },
        warnings: [],
    }
}

function createNotStartedState(input: {
    legacyFirebaseUid: string
    source: MigrationSourceKind
    targetContentEntityId?: string
    dryRun: boolean
    skipIndexing: boolean
    skipEmbeddings: boolean
    mode: 'full' | 'delta'
    cutoffAt?: string
    since?: string
}): MigrationState {
    const state = createInitialState(input)
    state.status = 'not_started'
    return state
}

function createIdleExecutionState(): MigrationExecutionState {
    return {
        status: 'idle',
    }
}

function createRunningExecutionState(): MigrationExecutionState {
    const now = new Date()
    return {
        status: 'running',
        lastStartedAt: now.toISOString(),
        lockExpiresAt: new Date(
            now.getTime() + EXECUTION_LOCK_TTL_MS,
        ).toISOString(),
    }
}

function withExecutionFinished(
    current: MigrationExecutionState | null,
): MigrationExecutionState {
    return {
        status: 'idle',
        lastStartedAt: current?.lastStartedAt,
        lastFinishedAt: new Date().toISOString(),
    }
}

function isExecutionLocked(execution: MigrationExecutionState | null): boolean {
    if (!execution || execution.status !== 'running') return false
    if (!execution.lockExpiresAt) return false
    const expiresAt = Date.parse(execution.lockExpiresAt)
    if (Number.isNaN(expiresAt)) return false
    return expiresAt > Date.now()
}

function addWarningToState(
    state: MigrationState,
    warning: MigrationWarning,
): void {
    state.warnings.push(warning)
    if (state.warnings.length > 100) {
        state.warnings = state.warnings.slice(-100)
    }
}

function chunkValues<T>(values: T[], size: number): T[][] {
    if (values.length === 0) {
        return []
    }
    const out: T[][] = []
    for (let i = 0; i < values.length; i += size) {
        out.push(values.slice(i, i + size))
    }
    return out
}

type LegacyLibraryLookup = {
    legacyId: string
    typeHint?: string | null
}

function legacyLookupKey(entry: LegacyLibraryLookup): string {
    const typeHint = entry.typeHint ?? ''
    return `${typeHint}|${entry.legacyId}`
}

function normalizeLegacyReferenceId(candidate: unknown): string | null {
    if (typeof candidate !== 'string') {
        return null
    }
    const trimmed = candidate.trim()
    if (trimmed === '' || trimmed === 'null') {
        return null
    }
    return trimmed
}

function parseLegacyImageIdentifier(identifier: string): {
    legacyId: string
    extension: string | null
} {
    let sourceIdentifier = identifier.trim()
    try {
        const url = new URL(sourceIdentifier)
        sourceIdentifier =
            url.searchParams.get('id') ??
            url.pathname.split('/').filter(Boolean).pop() ??
            sourceIdentifier
    } catch {
        // Bare legacy IDs and storage object names are the normal case.
    }
    const normalizedIdentifier = sourceIdentifier.split('?')[0].split('#')[0]
    const fileName =
        normalizedIdentifier.split('/').pop() ?? normalizedIdentifier
    const lastDotIndex = fileName.lastIndexOf('.')
    if (lastDotIndex <= 0) {
        return { legacyId: fileName, extension: null }
    }
    const legacyId = fileName.slice(0, lastDotIndex)
    const extension = fileName.slice(lastDotIndex + 1).toLowerCase()
    return {
        legacyId,
        extension: extension === 'svg+xml' ? 'svg' : extension,
    }
}

function normalizeImageMimeType(candidate: unknown): string | null {
    if (typeof candidate !== 'string') {
        return null
    }
    const normalized = candidate.split(';')[0].trim().toLowerCase()
    if (normalized === 'image/jpg') {
        return 'image/jpeg'
    }
    if (normalized === 'image/svg') {
        return 'image/svg+xml'
    }
    if (
        normalized === 'image/jpeg' ||
        normalized === 'image/png' ||
        normalized === 'image/webp' ||
        normalized === 'image/gif' ||
        normalized === 'image/svg+xml'
    ) {
        return normalized
    }
    return null
}

function inferImageMimeTypeFromExtension(
    extension: string | null | undefined,
): string | null {
    if (!extension) {
        return null
    }
    const normalizedExtension = extension.toLowerCase()
    if (normalizedExtension === 'jpg' || normalizedExtension === 'jpeg') {
        return 'image/jpeg'
    }
    if (normalizedExtension === 'png') {
        return 'image/png'
    }
    if (normalizedExtension === 'webp') {
        return 'image/webp'
    }
    if (normalizedExtension === 'gif') {
        return 'image/gif'
    }
    if (normalizedExtension === 'svg' || normalizedExtension === 'svg+xml') {
        return 'image/svg+xml'
    }
    return null
}

function inferImageMimeTypeFromBytes(content: Uint8Array): string | null {
    if (
        content.length >= 8 &&
        content[0] === 0x89 &&
        content[1] === 0x50 &&
        content[2] === 0x4e &&
        content[3] === 0x47 &&
        content[4] === 0x0d &&
        content[5] === 0x0a &&
        content[6] === 0x1a &&
        content[7] === 0x0a
    ) {
        return 'image/png'
    }

    if (
        content.length >= 3 &&
        content[0] === 0xff &&
        content[1] === 0xd8 &&
        content[2] === 0xff
    ) {
        return 'image/jpeg'
    }

    if (
        content.length >= 6 &&
        content[0] === 0x47 &&
        content[1] === 0x49 &&
        content[2] === 0x46 &&
        content[3] === 0x38 &&
        (content[4] === 0x37 || content[4] === 0x39) &&
        content[5] === 0x61
    ) {
        return 'image/gif'
    }

    if (
        content.length >= 12 &&
        content[0] === 0x52 &&
        content[1] === 0x49 &&
        content[2] === 0x46 &&
        content[3] === 0x46 &&
        content[8] === 0x57 &&
        content[9] === 0x45 &&
        content[10] === 0x42 &&
        content[11] === 0x50
    ) {
        return 'image/webp'
    }

    const preview = new TextDecoder()
        .decode(content.slice(0, 2048))
        .trimStart()
        .toLowerCase()
    if (
        preview.startsWith('<svg') ||
        (preview.startsWith('<?xml') && preview.includes('<svg'))
    ) {
        return 'image/svg+xml'
    }

    return null
}

async function downloadLegacyImageAsset(legacyImageId: string): Promise<{
    content: Uint8Array
    contentType: string | null
}> {
    const workerUrl = (
        Deno.env.get('MEMEX_V1_IMAGE_WORKER_URL') ??
        DEFAULT_LEGACY_IMAGE_WORKER_URL
    ).replace(/\/+$/, '')
    const response = await fetch(
        `${workerUrl}/images/get?id=${encodeURIComponent(legacyImageId)}`,
    )
    if (!response.ok) {
        throw new Error(
            `Legacy image download failed (${response.status}) for ${legacyImageId}`,
        )
    }

    const content = new Uint8Array(await response.arrayBuffer())
    if (content.length === 0) {
        throw new Error(`Legacy image ${legacyImageId} was empty`)
    }

    return {
        content,
        contentType: normalizeImageMimeType(
            response.headers.get('content-type'),
        ),
    }
}

function normalizeLegacyImageReferenceId(candidate: unknown): string | null {
    const normalized = normalizeLegacyReferenceId(candidate)
    if (!normalized) {
        return null
    }
    return parseLegacyImageIdentifier(normalized).legacyId
}

function normalizePotentialImageLegacyReferenceId(
    candidate: unknown,
): string | null {
    const normalized = normalizeLegacyReferenceId(candidate)
    if (!normalized) {
        return null
    }
    const hasImageSuffix =
        /\.(png|jpe?g|webp|gif|svg(?:\+xml)?)(?:[?#].*)?$/i.test(normalized)
    if (!hasImageSuffix) {
        return normalized
    }
    return parseLegacyImageIdentifier(normalized).legacyId
}

function selectorTargetTypeHint(selectorType: string): string | undefined {
    if (
        selectorType === 'youtube-segment' ||
        selectorType === 'youtube-screenshot' ||
        selectorType === 'youtube-range-selector'
    ) {
        return 'youtube'
    }
    if (selectorType === 'text-selector' || selectorType === 'page-segment') {
        return 'web'
    }
    if (selectorType === 'image') {
        return 'image'
    }
    return undefined
}

function resolveLibraryIdFromLegacyLookup(
    lookup: Map<string, string>,
    entry: LegacyLibraryLookup,
): string | null {
    return (
        lookup.get(legacyLookupKey(entry)) ??
        lookup.get(legacyLookupKey({ legacyId: entry.legacyId })) ??
        null
    )
}

function selectorTypeFromRaw(selectorObj: Record<string, unknown>): string {
    return (
        (typeof selectorObj.type === 'string' && selectorObj.type) ||
        (typeof selectorObj.selectorType === 'string' &&
            selectorObj.selectorType) ||
        (typeof selectorObj.selector_type === 'string' &&
            selectorObj.selector_type) ||
        'text-selector'
    )
}

function selectorTargetLegacyIdFromRaw(
    selectorObj: Record<string, unknown>,
    fallbackLegacyId?: string,
): string | null {
    const normalized = normalizeLegacyReferenceId(
        (typeof selectorObj.contentId === 'string' && selectorObj.contentId) ||
            (typeof selectorObj.content_id === 'string' &&
                selectorObj.content_id) ||
            (typeof selectorObj.targetId === 'string' &&
                selectorObj.targetId) ||
            (typeof selectorObj.target_id === 'string' &&
                selectorObj.target_id) ||
            (fallbackLegacyId ?? ''),
    )
    if (!normalized) {
        return null
    }
    const selectorType = selectorTypeFromRaw(selectorObj)
    if (selectorType === 'image') {
        return parseLegacyImageIdentifier(normalized).legacyId
    }
    return normalized
}

function selectorImageLegacyIdFromRaw(
    selectorObj: Record<string, unknown>,
): string | null {
    const imageCandidate =
        (typeof selectorObj.imageId === 'string' && selectorObj.imageId) ||
        (typeof selectorObj.image_id === 'string' && selectorObj.image_id) ||
        (typeof selectorObj.image === 'string' && selectorObj.image) ||
        null
    return normalizeLegacyImageReferenceId(imageCandidate)
}

async function resolveLibraryIdsForLegacyEntries(
    deps: WrapperDeps,
    userId: string,
    entries: LegacyLibraryLookup[],
): Promise<Map<string, string>> {
    const result = new Map<string, string>()
    const normalizedEntries = entries
        .filter(
            (entry) =>
                typeof entry.legacyId === 'string' &&
                entry.legacyId.trim() !== '',
        )
        .map((entry) => ({
            legacyId: entry.legacyId.trim(),
            typeHint: entry.typeHint?.trim() || undefined,
        }))
    if (normalizedEntries.length === 0) {
        return result
    }

    const uniqueEntries = [
        ...new Map(
            normalizedEntries.map((entry) => [legacyLookupKey(entry), entry]),
        ).values(),
    ]
    const legacyIds = [...new Set(uniqueEntries.map((entry) => entry.legacyId))]
    const uuidLegacyIds = legacyIds.filter((legacyId) => isUuid(legacyId))
    const directLibraryIdByLegacyId = new Map<string, string>()

    if (uuidLegacyIds.length > 0) {
        for (const idsChunk of chunkValues(
            uuidLegacyIds,
            IN_QUERY_CHUNK_SIZE,
        )) {
            const { data, error } = await deps.db
                .from('user_content_entities')
                .select('id')
                .eq('user_id', userId)
                .in('id', idsChunk)
            if (error) throw error
            for (const row of data ?? []) {
                const libraryId = String(row.id)
                directLibraryIdByLegacyId.set(libraryId, libraryId)
            }
        }
    }

    if (uuidLegacyIds.length > 0) {
        for (const idsChunk of chunkValues(
            uuidLegacyIds,
            IN_QUERY_CHUNK_SIZE,
        )) {
            const { data, error } = await deps.db
                .from('user_content_entities')
                .select('id,content_id')
                .eq('user_id', userId)
                .in('content_id', idsChunk)
            if (error) throw error
            for (const row of data ?? []) {
                directLibraryIdByLegacyId.set(
                    String(row.content_id),
                    String(row.id),
                )
            }
        }
    }

    const contentRows: Array<{
        id: string
        external_id: string
        type: string
    }> = []
    for (const idsChunk of chunkValues(legacyIds, IN_QUERY_CHUNK_SIZE)) {
        const { data, error } = await deps.db
            .from('content_entities')
            .select('id,external_id,type')
            .in('external_id', idsChunk)
        if (error) throw error
        for (const row of data ?? []) {
            if (!row.external_id || !row.type) continue
            contentRows.push({
                id: String(row.id),
                external_id: String(row.external_id),
                type: String(row.type),
            })
        }
    }

    const contentIds = [...new Set(contentRows.map((row) => row.id))]
    const libraryIdByContentId = new Map<string, string>()
    for (const idsChunk of chunkValues(contentIds, IN_QUERY_CHUNK_SIZE)) {
        const { data, error } = await deps.db
            .from('user_content_entities')
            .select('id,content_id')
            .eq('user_id', userId)
            .in('content_id', idsChunk)
        if (error) throw error
        for (const row of data ?? []) {
            libraryIdByContentId.set(String(row.content_id), String(row.id))
        }
    }

    const contentRowsByExternalId = new Map<
        string,
        Array<{ id: string; type: string }>
    >()
    for (const row of contentRows) {
        const list = contentRowsByExternalId.get(row.external_id) ?? []
        list.push({ id: row.id, type: row.type })
        contentRowsByExternalId.set(row.external_id, list)
    }

    for (const entry of uniqueEntries) {
        const directLibraryId = directLibraryIdByLegacyId.get(entry.legacyId)
        if (directLibraryId) {
            result.set(legacyLookupKey(entry), directLibraryId)
            continue
        }
        const candidates = contentRowsByExternalId.get(entry.legacyId) ?? []
        const matchingByType = entry.typeHint
            ? candidates.filter(
                  (candidate) => candidate.type === entry.typeHint,
              )
            : candidates
        const orderedCandidates =
            matchingByType.length > 0 ? matchingByType : candidates
        const chosen = orderedCandidates.find((candidate) =>
            libraryIdByContentId.has(candidate.id),
        )
        if (!chosen) continue
        const libraryId = libraryIdByContentId.get(chosen.id)
        if (libraryId) {
            result.set(legacyLookupKey(entry), libraryId)
        }
    }

    return result
}

// Page HTML and transcripts are stored in object storage; the written
// metadata keeps only their references.
async function offloadContentRowBodies(
    deps: WrapperDeps,
    rows: Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
    const offloadedRows: Record<string, unknown>[] = []
    for (const row of rows) {
        const metadata = row.metadata
        offloadedRows.push(
            metadata && typeof metadata === 'object' && !Array.isArray(metadata)
                ? {
                      ...row,
                      metadata:
                          await deps.storage.contentBodies.offloadMetadataBodies(
                              String(row.id),
                              metadata as Record<string, unknown>,
                          ),
                  }
                : row,
        )
    }
    return offloadedRows
}

async function filterNewContentRowsById(
    deps: WrapperDeps,
    rows: Record<string, unknown>[],
): Promise<{
    rowsToUpsert: Record<string, unknown>[]
    skippedExistingIds: string[]
}> {
    if (rows.length === 0) {
        return { rowsToUpsert: [], skippedExistingIds: [] }
    }

    const ids = [
        ...new Set(
            rows
                .map((row) => row.id)
                .filter(
                    (id): id is string =>
                        typeof id === 'string' && id.trim() !== '',
                ),
        ),
    ]
    if (ids.length === 0) {
        return { rowsToUpsert: rows, skippedExistingIds: [] }
    }

    const existingById = new Map<
        string,
        {
            id: string
            type: string | null
            external_id: string | null
            user_id: string | null
        }
    >()
    for (const idsChunk of chunkValues(ids, IN_QUERY_CHUNK_SIZE)) {
        const { data, error } = await deps.db
            .from('content_entities')
            .select('id,type,external_id,user_id')
            .in('id', idsChunk)
        if (error) throw error
        for (const row of data ?? []) {
            if (row.id) {
                existingById.set(String(row.id), {
                    id: String(row.id),
                    type: typeof row.type === 'string' ? row.type : null,
                    external_id:
                        typeof row.external_id === 'string'
                            ? row.external_id
                            : null,
                    user_id:
                        typeof row.user_id === 'string' ? row.user_id : null,
                })
            }
        }
    }

    if (existingById.size === 0) {
        return { rowsToUpsert: rows, skippedExistingIds: [] }
    }

    const normalizeNullableString = (value: unknown): string | null =>
        typeof value === 'string' && value.trim() !== '' ? value : null

    const isSameIdentity = (
        existing: {
            type: string | null
            external_id: string | null
            user_id: string | null
        },
        incoming: Record<string, unknown>,
    ): boolean => {
        const incomingType = normalizeNullableString(incoming.type)
        const incomingExternalId = normalizeNullableString(incoming.external_id)
        const incomingUserId = normalizeNullableString(incoming.user_id)

        if (!existing.type || !incomingType || existing.type !== incomingType) {
            return false
        }
        if (
            existing.external_id != null &&
            incomingExternalId != null &&
            existing.external_id !== incomingExternalId
        ) {
            return false
        }
        if (existing.user_id !== incomingUserId) {
            return false
        }
        return true
    }

    const skippedExistingIds = new Set<string>()
    const rowsToUpsert = rows.filter((row) => {
        const id = row.id
        if (typeof id !== 'string') {
            return true
        }
        const existing = existingById.get(id)
        if (!existing) {
            return true
        }
        const keepForUpdate = isSameIdentity(existing, row)
        if (!keepForUpdate) {
            skippedExistingIds.add(id)
        }
        return keepForUpdate
    })
    return {
        rowsToUpsert,
        skippedExistingIds: [...skippedExistingIds],
    }
}

function dedupeReferencePairs<
    T extends {
        source_library_id: string
        target_library_id: string
    },
>(rows: T[]): T[] {
    const seen = new Set<string>()
    const deduped: T[] = []
    for (const row of rows) {
        const key = `${row.source_library_id}|${row.target_library_id}`
        if (seen.has(key)) continue
        seen.add(key)
        deduped.push(row)
    }
    return deduped
}

function isUserContentEntityUserContentConflict(
    error: {
        message?: string
    } | null,
): boolean {
    return Boolean(
        error?.message?.includes(
            'user_content_entities_user_id_content_id_key',
        ),
    )
}

function toProgressResponse(
    action: 'start' | 'status' | 'process',
    userId: string,
    state: MigrationState,
    execution: MigrationExecutionState,
): MigrationProgressResponse {
    return {
        action,
        userId,
        state,
        execution,
        completed: state.status === 'complete' || state.phase === 'complete',
        nextSuggestedAction:
            state.status === 'running' && state.phase !== 'complete'
                ? 'process'
                : 'none',
    }
}

function normalizeProfileSettings(raw: unknown): Record<string, unknown> {
    return raw && typeof raw === 'object'
        ? (raw as Record<string, unknown>)
        : {}
}

function getStateFromSettings(
    settings: Record<string, unknown>,
): MigrationState | null {
    const raw = settings[MIGRATION_SETTINGS_KEY]
    if (!raw || typeof raw !== 'object') return null
    const candidate = raw as Partial<MigrationState>
    if (
        candidate.version !== 1 ||
        typeof candidate.legacyFirebaseUid !== 'string' ||
        typeof candidate.phase !== 'string' ||
        typeof candidate.status !== 'string'
    ) {
        return null
    }
    const normalized = { ...candidate } as MigrationState
    normalized.skipIndexing = Boolean(normalized.skipIndexing)
    normalized.skipEmbeddings = Boolean(normalized.skipEmbeddings)
    normalized.mode = normalized.mode === 'delta' ? 'delta' : 'full'
    if (normalized.cutoffAt) {
        normalized.cutoffAt = parseIsoBoundary(
            normalized.cutoffAt,
            'state.cutoffAt',
        )
    }
    if (normalized.since) {
        normalized.since = parseIsoBoundary(normalized.since, 'state.since')
    }
    return normalized
}

function getExecutionFromSettings(
    settings: Record<string, unknown>,
): MigrationExecutionState {
    const raw = settings[MIGRATION_EXECUTION_KEY]
    if (!raw || typeof raw !== 'object') {
        return createIdleExecutionState()
    }
    const candidate = raw as Partial<MigrationExecutionState>
    if (candidate.status !== 'idle' && candidate.status !== 'running') {
        return createIdleExecutionState()
    }
    return {
        status: candidate.status,
        lockExpiresAt: candidate.lockExpiresAt,
        lastStartedAt: candidate.lastStartedAt,
        lastFinishedAt: candidate.lastFinishedAt,
    }
}

async function readProfileSettings(
    deps: WrapperDeps,
    userId: string,
): Promise<{ settings: Record<string, unknown>; updatedAt?: string }> {
    const { data, error } = await deps.db
        .from('user_profiles')
        .select('settings, updated_at')
        .eq('id', userId)
        .maybeSingle()
    if (error) throw error
    return {
        settings: normalizeProfileSettings(data?.settings),
        updatedAt: data?.updated_at,
    }
}

async function saveMigrationSnapshot(
    deps: WrapperDeps,
    userId: string,
    input: {
        state?: MigrationState
        execution?: MigrationExecutionState
        expectedProfile?: {
            settings: Record<string, unknown>
            updatedAt: string
        }
    },
): Promise<boolean> {
    const { settings } =
        input.expectedProfile ?? (await readProfileSettings(deps, userId))
    const nextSettings = {
        ...settings,
        ...(input.state ? { [MIGRATION_SETTINGS_KEY]: input.state } : {}),
        ...(input.execution
            ? { [MIGRATION_EXECUTION_KEY]: input.execution }
            : {}),
    }
    const update = deps.db
        .from('user_profiles')
        .update({
            settings: nextSettings,
            updated_at: new Date().toISOString(),
        })
        .eq('id', userId)
    if (input.expectedProfile) {
        const { data, error } = await update
            .eq('updated_at', input.expectedProfile.updatedAt)
            .select('id')
            .maybeSingle()
        if (error) throw error
        return data != null
    }
    const { error } = await update
    if (error) throw error
    return true
}

async function readMigrationSnapshot(
    deps: WrapperDeps,
    userId: string,
): Promise<{
    profile: Awaited<ReturnType<typeof readProfileSettings>>
    state: MigrationState | null
    execution: MigrationExecutionState
}> {
    const profile = await readProfileSettings(deps, userId)
    return {
        profile,
        state: getStateFromSettings(profile.settings),
        execution: getExecutionFromSettings(profile.settings),
    }
}

async function assertUserProfileExists(
    deps: WrapperDeps,
    userId: string,
): Promise<void> {
    const { data, error } = await deps.db
        .from('user_profiles')
        .select('id')
        .eq('id', userId)
        .maybeSingle()
    if (error) throw error
    if (data?.id) return

    const authEmail = await maybeGetAuthUserEmail(deps, userId)
    const nowIso = new Date().toISOString()
    const { error: upsertError } = await deps.db.from('user_profiles').upsert({
        id: userId,
        email: authEmail ?? `${userId}@memex.migrated`,
        settings: {},
        created_at: nowIso,
        updated_at: nowIso,
    })
    if (upsertError) throw upsertError
}

function advancePhase(state: MigrationState, nextPhase: MigrationPhase): void {
    state.phase = nextPhase
    state.updatedAt = new Date().toISOString()
}

function completeMigration(state: MigrationState): void {
    const now = new Date().toISOString()
    state.phase = 'complete'
    state.status = 'complete'
    state.completedAt = now
    state.updatedAt = now
}

async function stepProfilePhase(
    deps: WrapperDeps,
    firestore: FirestoreClientLike,
    state: MigrationState,
    userId: string,
): Promise<void> {
    const legacyUid = state.legacyFirebaseUid
    const userPath = `users/${legacyUid}`
    const [userDoc, collectionIds, entitlementsDoc] = await Promise.all([
        firestore.getDocument(userPath),
        firestore.listCollectionIds(userPath),
        firestore.getDocument(`${userPath}/entitlements/current`),
    ])
    const oldUser = userDoc?.data ?? {}
    const oldSettings =
        oldUser.settings && typeof oldUser.settings === 'object'
            ? (oldUser.settings as Record<string, unknown>)
            : {}
    const { settings: existingSettings } = await readProfileSettings(
        deps,
        userId,
    )
    const mergedSettings = {
        ...oldSettings,
        ...existingSettings,
        legacyFirebaseUid: legacyUid,
    }
    const authEmail = await maybeGetAuthUserEmail(deps, userId)
    const profileRow = {
        id: userId,
        email:
            (typeof oldUser.email === 'string' && oldUser.email) ||
            authEmail ||
            `${userId}@memex.migrated`,
        picture: typeof oldUser.picture === 'string' ? oldUser.picture : null,
        featurebase_jwt_token:
            typeof oldUser.featurebaseJwtToken === 'string'
                ? oldUser.featurebaseJwtToken
                : null,
        settings: mergedSettings,
        created_at: toIso(oldUser.createdAt, userDoc?.createTime),
        updated_at: toIso(oldUser.updatedAt, userDoc?.updateTime),
    }
    const publicProfileRow = {
        user_id: userId,
        display_name: typeof oldUser.name === 'string' ? oldUser.name : null,
        bio: typeof oldUser.bio === 'string' ? oldUser.bio : null,
        metadata: {
            x_com: {
                handle:
                    typeof oldUser.twitterHandle === 'string'
                        ? oldUser.twitterHandle
                        : null,
                display_name:
                    typeof oldUser.twitterDisplayName === 'string'
                        ? oldUser.twitterDisplayName
                        : typeof oldUser.name === 'string'
                          ? oldUser.name
                          : null,
                user_id:
                    typeof oldUser.twitterUserId === 'string'
                        ? oldUser.twitterUserId
                        : null,
                bio:
                    typeof oldUser.twitterBio === 'string'
                        ? oldUser.twitterBio
                        : typeof oldUser.bio === 'string'
                          ? oldUser.bio
                          : null,
                profile_picture_url:
                    typeof oldUser.twitterProfilePictureUrl === 'string'
                        ? oldUser.twitterProfilePictureUrl
                        : null,
            },
        },
        created_at: toIso(oldUser.createdAt, userDoc?.createTime),
        updated_at: toIso(oldUser.updatedAt, userDoc?.updateTime),
    }
    const shouldMigrateProfileDoc = userDoc
        ? shouldIncludeDocByWindow(state, userDoc)
        : false
    if (!state.dryRun && (state.mode !== 'delta' || shouldMigrateProfileDoc)) {
        const { error } = await deps.db.from('user_profiles').upsert(profileRow)
        if (error) throw error

        const { error: publicProfileError } = await deps.db
            .from('user_public_profiles')
            .upsert(publicProfileRow, { onConflict: 'user_id' })
        if (publicProfileError) throw publicProfileError
    }
    state.migratedCounts.user_profiles = shouldMigrateProfileDoc ? 1 : 0
    if (entitlementsDoc && shouldIncludeDocByWindow(state, entitlementsDoc)) {
        state.firestoreCounts.entitlements = 1
    }
    const unknownCollections = collectionIds.filter(
        (name) =>
            ![
                'contentEntities',
                'contentSourceEntities',
                'tags',
                'tagFolders',
                'aiChatThreads',
                'promptTemplates',
                'entitlements',
                'searchIndex',
            ].includes(name),
    )
    if (unknownCollections.length > 0) {
        addWarningToState(state, {
            code: 'UNKNOWN_USER_COLLECTIONS',
            message: 'Found unknown user collections that were not migrated',
            details: { collections: unknownCollections },
        })
    }
    advancePhase(state, 'tags')
}

async function fetchExistingTagIds(
    deps: WrapperDeps,
    userId: string,
    tagIds: string[],
): Promise<Set<string>> {
    if (tagIds.length === 0) return new Set()
    const result = new Set<string>()
    const uniqueIds = [...new Set(tagIds)]
    for (const idsChunk of chunkValues(uniqueIds, IN_QUERY_CHUNK_SIZE)) {
        const { data, error } = await deps.db
            .from('user_tags')
            .select('id')
            .eq('user_id', userId)
            .in('id', idsChunk)
        if (error) throw error
        for (const row of data ?? []) {
            result.add(String(row.id))
        }
    }
    return result
}

async function fetchExistingLibraryIds(
    deps: WrapperDeps,
    userId: string,
    libraryIds: string[],
): Promise<Set<string>> {
    if (libraryIds.length === 0) return new Set()
    const result = new Set<string>()
    const uniqueIds = [...new Set(libraryIds)]
    for (const idsChunk of chunkValues(uniqueIds, IN_QUERY_CHUNK_SIZE)) {
        const { data, error } = await deps.db
            .from('user_content_entities')
            .select('id')
            .eq('user_id', userId)
            .in('id', idsChunk)
        if (error) throw error
        for (const row of data ?? []) {
            result.add(String(row.id))
        }
    }
    return result
}

async function fetchExistingContentEntityIds(
    deps: WrapperDeps,
    contentIds: string[],
): Promise<Set<string>> {
    if (contentIds.length === 0) return new Set()
    const result = new Set<string>()
    const uniqueIds = [...new Set(contentIds)]
    for (const idsChunk of chunkValues(uniqueIds, IN_QUERY_CHUNK_SIZE)) {
        const { data, error } = await deps.db
            .from('content_entities')
            .select('id')
            .in('id', idsChunk)
        if (error) throw error
        for (const row of data ?? []) {
            result.add(String(row.id))
        }
    }
    return result
}

async function fetchExistingLibraryByContentId(
    deps: WrapperDeps,
    userId: string,
    contentIds: string[],
): Promise<Map<string, string>> {
    if (contentIds.length === 0) return new Map()
    const map = new Map<string, string>()
    const uniqueIds = [...new Set(contentIds)]
    for (const idsChunk of chunkValues(uniqueIds, IN_QUERY_CHUNK_SIZE)) {
        const { data, error } = await deps.db
            .from('user_content_entities')
            .select('id,content_id')
            .eq('user_id', userId)
            .in('content_id', idsChunk)
        if (error) throw error
        for (const row of data ?? []) {
            const contentId = String(row.content_id)
            const libraryId = String(row.id)
            map.set(contentId, libraryId)
        }
    }
    return map
}

async function stepTagsPhase(
    deps: WrapperDeps,
    firestore: FirestoreClientLike,
    state: MigrationState,
    userId: string,
    pageSize: number,
): Promise<void> {
    const page = await firestore.listCollectionDocsPage(
        `users/${state.legacyFirebaseUid}/tags`,
        {
            pageSize,
            pageToken: state.cursors?.tags ?? null,
        },
    )
    const rows: Array<Record<string, unknown>> = []
    const docsToMigrate = page.docs.filter((tagDoc) =>
        shouldIncludeDocByWindow(state, tagDoc),
    )
    for (const tagDoc of docsToMigrate) {
        const tagData = tagDoc.data
        rows.push({
            id: await mapTagIdDeterministic(userId, tagDoc.id),
            user_id: userId,
            name: typeof tagData.name === 'string' ? tagData.name : tagDoc.id,
            created_at: toIso(tagData.createdAt, tagDoc.createTime),
            updated_at: toIso(tagData.updatedAt, tagDoc.updateTime),
        })
    }
    if (!state.dryRun && rows.length > 0) {
        const { error } = await deps.db.from('user_tags').upsert(rows)
        if (error) throw error
    }
    state.firestoreCounts.tags += docsToMigrate.length
    state.migratedCounts.user_tags += rows.length
    state.cursors = { ...state.cursors, tags: page.nextPageToken }
    if (!page.nextPageToken) {
        advancePhase(state, 'folders')
    }
}

async function stepFoldersPhase(
    deps: WrapperDeps,
    firestore: FirestoreClientLike,
    state: MigrationState,
    userId: string,
    pageSize: number,
): Promise<void> {
    const page = await firestore.listCollectionDocsPage(
        `users/${state.legacyFirebaseUid}/tagFolders`,
        {
            pageSize,
            pageToken: state.cursors?.folders ?? null,
        },
    )
    const userFolderRows: Record<string, unknown>[] = []
    let migratedFolderCount = 0
    for (const folderDoc of page.docs) {
        const folderData = folderDoc.data
        const memberDocs = await firestore.listCollectionDocs(
            `users/${state.legacyFirebaseUid}/tagFolders/${folderDoc.id}/folderMembers`,
        )
        const includeByParentTimestamp = shouldIncludeDocByWindow(
            state,
            folderDoc,
        )
        const includeByChildTimestamp =
            state.mode === 'delta' &&
            memberDocs.some((memberDoc) =>
                shouldIncludeDocByWindow(state, memberDoc),
            )
        if (!includeByParentTimestamp && !includeByChildTimestamp) {
            continue
        }
        migratedFolderCount += 1
        const folderId = await mapFolderIdDeterministic(userId, folderDoc.id)
        const rawParent =
            (typeof folderData.parentId === 'string' && folderData.parentId) ||
            (typeof folderData.parent_id === 'string' &&
                folderData.parent_id) ||
            ''
        const parentId = rawParent
            ? await mapFolderIdDeterministic(userId, rawParent)
            : null
        const members: Array<{
            id: string
            type: string
            position: number
        }> = []
        for (const [index, memberDoc] of memberDocs.entries()) {
            const memberData = memberDoc.data
            const memberType =
                typeof memberData.type === 'string' ? memberData.type : 'tag'
            const sourceMemberId =
                (typeof memberData.id === 'string' && memberData.id) ||
                memberDoc.id
            let mappedMemberId = sourceMemberId
            if (memberType === 'tag') {
                mappedMemberId = await mapTagIdDeterministic(
                    userId,
                    sourceMemberId,
                )
            }
            if (memberType === 'folder') {
                mappedMemberId = await mapFolderIdDeterministic(
                    userId,
                    sourceMemberId,
                )
            }
            members.push({
                id: mappedMemberId,
                type: memberType,
                position:
                    typeof memberData.position === 'number'
                        ? memberData.position
                        : Number.parseInt(
                              String(memberData.position ?? index),
                              10,
                          ),
            })
        }
        userFolderRows.push({
            id: folderId,
            user_id: userId,
            name:
                typeof folderData.name === 'string'
                    ? folderData.name
                    : folderDoc.id,
            parent_id: parentId,
            members,
            created_at: toIso(folderData.createdAt, folderDoc.createTime),
            updated_at: toIso(folderData.updatedAt, folderDoc.updateTime),
        })
    }

    if (!state.dryRun && userFolderRows.length > 0) {
        const { error } = await deps.db
            .from('user_folders')
            .upsert(userFolderRows)
        if (error) throw error
    }
    state.firestoreCounts.tagFolders += migratedFolderCount
    state.migratedCounts.user_folders += userFolderRows.length

    state.cursors = { ...state.cursors, folders: page.nextPageToken }
    if (!page.nextPageToken) {
        // Assets are migrated before content entities because some migrated
        // content/selector/thread references rely on image library IDs already
        // existing in user_content_entities.
        advancePhase(state, 'assets')
    }
}

async function stepContentPhase(
    deps: WrapperDeps,
    firestore: FirestoreClientLike,
    state: MigrationState,
    userId: string,
    pageSize: number,
): Promise<void> {
    const rawContentPass = (state.cursors?.contentPass ?? '') as string
    const contentPass =
        rawContentPass === 'annotation'
            ? 'annotation'
            : rawContentPass === 'non-annotation-non-image' ||
                rawContentPass === 'non-annotation'
              ? 'non-annotation-non-image'
              : 'image'
    const pageToken =
        contentPass === 'annotation'
            ? (state.cursors?.contentAnnotation ?? null)
            : contentPass === 'non-annotation-non-image'
              ? (state.cursors?.contentNonAnnotation ??
                state.cursors?.content ??
                null)
              : (state.cursors?.contentImage ?? state.cursors?.content ?? null)

    const contentCollectionPath = `users/${state.legacyFirebaseUid}/contentEntities`
    const parsedSinceMs =
        state.mode === 'delta' && state.since
            ? Date.parse(state.since)
            : Number.NaN
    const parsedCutoffMs =
        state.mode === 'delta' && state.cutoffAt
            ? Date.parse(state.cutoffAt)
            : Number.NaN
    const sinceMs = Number.isFinite(parsedSinceMs) ? parsedSinceMs : null
    const cutoffMs = Number.isFinite(parsedCutoffMs) ? parsedCutoffMs : null
    const shouldUseTimeWindowPaging =
        state.mode === 'delta' && (sinceMs != null || cutoffMs != null)

    const page = shouldUseTimeWindowPaging
        ? await firestore.listCollectionDocsPageByTimeWindow(
              contentCollectionPath,
              {
                  pageSize,
                  pageToken,
                  sinceMs,
                  cutoffMs,
                  timestampField:
                      contentPass === 'image' ? 'createdAt' : 'updatedAt',
              },
          )
        : await firestore.listCollectionDocsPage(contentCollectionPath, {
              pageSize,
              pageToken,
          })
    const contentRows: Record<string, unknown>[] = []
    const libraryRows: Record<string, unknown>[] = []
    const relationRows: Record<string, string>[] = []
    const tagIdsForValidation: string[] = []
    const docsToMigrate = page.docs.filter((contentDoc) =>
        shouldIncludeDocByWindow(state, contentDoc),
    )
    const targetContentEntityId = state.targetContentEntityId?.trim()
    const filteredDocsToMigrate = targetContentEntityId
        ? docsToMigrate.filter((contentDoc) => {
              if (contentDoc.id === targetContentEntityId) {
                  return true
              }
              const type = normalizeContentType(contentDoc.data.type)
              if (type !== 'image') {
                  return false
              }
              return (
                  parseLegacyImageIdentifier(contentDoc.id).legacyId ===
                  targetContentEntityId
              )
          })
        : docsToMigrate
    const docsForCurrentPass = filteredDocsToMigrate.filter((contentDoc) => {
        const type = normalizeContentType(contentDoc.data.type)
        if (contentPass === 'image') {
            return type === 'image'
        }
        if (contentPass === 'non-annotation-non-image') {
            return type !== 'annotation' && type !== 'image'
        }
        return type === 'annotation'
    })
    const imageContentIds = await Promise.all(
        docsForCurrentPass
            .filter(
                (contentDoc) =>
                    normalizeContentType(contentDoc.data.type) === 'image',
            )
            .map((contentDoc) =>
                mapContentIdByTypeDeterministic(
                    userId,
                    normalizeLegacyIdForType(contentDoc.id, 'image'),
                    'image',
                ),
            ),
    )
    const existingImageLibraryByContentId = state.dryRun
        ? new Map<string, string>()
        : await fetchExistingLibraryByContentId(deps, userId, imageContentIds)
    const handledLegacyInlineImageIds = new Set<string>()

    for (const contentDoc of docsForCurrentPass) {
        const raw = contentDoc.data
        const type = normalizeContentType(raw.type)
        const rawLegacyId = contentDoc.id
        const legacyId = normalizeLegacyIdForType(rawLegacyId, type)
        const newContentId = await mapContentIdByTypeDeterministic(
            userId,
            legacyId,
            type,
        )
        const deterministicLibraryId = await mapLibraryIdByTypeDeterministic(
            userId,
            legacyId,
            type,
        )
        const newLibraryId =
            (type === 'image'
                ? existingImageLibraryByContentId.get(newContentId)
                : null) ?? deterministicLibraryId

        let rawForMetadata = raw
        if (type === 'annotation') {
            const normalizedAnnotationContent =
                normalizeAnnotationContentForMigration(raw.content, raw.comment)
            const annotationReferenceIds =
                extractMemexReferenceContentIdsFromTiptapJSON(
                    normalizedAnnotationContent.content,
                )
                    .map((value) =>
                        normalizePotentialImageLegacyReferenceId(value),
                    )
                    .filter((value): value is string => value != null)
            const resolvedAnnotationLibraryIds =
                annotationReferenceIds.length > 0
                    ? await resolveLibraryIdsForLegacyEntries(
                          deps,
                          userId,
                          annotationReferenceIds.map((legacyId) => ({
                              legacyId,
                          })),
                      )
                    : new Map<string, string>()

            for (const legacyImageId of normalizedAnnotationContent.legacyInlineImageIds) {
                if (handledLegacyInlineImageIds.has(legacyImageId)) {
                    continue
                }
                handledLegacyInlineImageIds.add(legacyImageId)

                const mappedImageId = await mapLegacyImageIdDeterministic(
                    userId,
                    legacyImageId,
                )
                const imageLibraryId =
                    resolveLibraryIdFromLegacyLookup(
                        resolvedAnnotationLibraryIds,
                        { legacyId: legacyImageId, typeHint: 'image' },
                    ) ?? mappedImageId
                const storagePath = `images/${userId}/${mappedImageId}`

                if (!state.dryRun) {
                    try {
                        const asset =
                            await downloadLegacyImageAsset(legacyImageId)
                        const detectedContentType =
                            asset.contentType ??
                            inferImageMimeTypeFromBytes(asset.content)
                        const contentType = detectedContentType ?? 'image/png'
                        if (!detectedContentType) {
                            addWarningToState(state, {
                                code: 'ASSET_CONTENT_TYPE_FALLBACK',
                                message: `Falling back to image/png for legacy inline image ${legacyImageId} because its content type could not be determined.`,
                                details: { path: storagePath },
                            })
                        }

                        await deps.storage.images.uploadImageAsset({
                            storagePath,
                            bytes: asset.content,
                            contentType,
                        })
                    } catch (error) {
                        throw new Error(
                            `Failed to migrate legacy inline image ${legacyImageId}: ${serializeErrorForState(error)}`,
                            { cause: error },
                        )
                    }
                }

                const createdAtIso = toIso(raw.createdAt, contentDoc.createTime)
                const updatedAtIso = toIso(raw.updatedAt, contentDoc.updateTime)
                contentRows.push({
                    id: mappedImageId,
                    type: 'image',
                    user_id: userId,
                    external_id: legacyImageId,
                    metadata: {
                        type: 'image',
                        asset_id: mappedImageId,
                        storage_path: storagePath,
                        is_reference: true,
                    },
                    created_at: createdAtIso,
                    updated_at: updatedAtIso,
                })
                libraryRows.push({
                    id: imageLibraryId,
                    user_id: userId,
                    content_id: mappedImageId,
                    created_at: createdAtIso,
                })
            }

            const hasLegacyAnnotationHtml =
                (typeof raw.content === 'string' &&
                    raw.content.trim() !== '') ||
                (typeof raw.comment === 'string' && raw.comment.trim() !== '')
            if (
                (!raw.content ||
                    typeof raw.content !== 'object' ||
                    !Array.isArray(
                        (raw.content as Record<string, unknown>).content,
                    )) &&
                !hasLegacyAnnotationHtml
            ) {
                addWarningToState(state, {
                    code: 'ANNOTATION_CONTENT_DEFAULTED',
                    message:
                        'Annotation content was missing or invalid in source data; defaulted to an empty ProseMirror doc during migration.',
                    details: { legacyId },
                })
            }
            rawForMetadata = {
                ...raw,
                content: await rewriteProseMirrorReferenceIds({
                    value: normalizedAnnotationContent.content,
                    userId,
                    resolveLibraryId: (legacyId) =>
                        resolvedAnnotationLibraryIds.get(
                            legacyLookupKey({ legacyId }),
                        ) ?? null,
                }),
            }
        }

        const metadata = normalizeContentMetadata(rawForMetadata)
        const sourceDoc = await firestore.getDocument(
            `users/${state.legacyFirebaseUid}/contentSourceEntities/${rawLegacyId}`,
        )
        const sourceMetadata =
            sourceDoc && shouldIncludeDocByWindow(state, sourceDoc)
                ? normalizeContentSourceMetadata(sourceDoc.data)
                : {}
        const mergedMetadata: Record<string, unknown> = {
            ...(metadata as Record<string, unknown>),
            ...sourceMetadata,
        }

        if (type === 'youtube') {
            const transcriptByLanguage =
                normalizeLocalizedTranscriptMapForMetadata(
                    mergedMetadata.transcript,
                    'en',
                )
            const summaryByLanguage = normalizeLocalizedSummaryMapForMetadata(
                mergedMetadata.summary,
                'en',
            )
            const languageDocsNested = await Promise.all(
                YOUTUBE_SHARED_TRANSCRIPT_COLLECTION_NAMES.map(
                    (collectionName) =>
                        firestore.listCollectionDocs(
                            `sharedData/transcripts/${collectionName}/${legacyId}/languages`,
                        ),
                ),
            )
            const languageDocs = languageDocsNested.flat()
            for (const languageDoc of languageDocs) {
                const languageData = languageDoc.data ?? {}
                const languageKey = normalizeLanguageKeyForMetadata(
                    languageDoc.id ??
                        languageData.language ??
                        languageData.languageCode ??
                        languageData.language_code,
                )
                if (!languageKey) {
                    addWarningToState(state, {
                        code: 'YOUTUBE_SHAREDDATA_LANGUAGE_INVALID',
                        message:
                            'Skipping sharedData YouTube language doc with invalid language key.',
                        details: {
                            externalId: legacyId,
                            path: languageDoc.path,
                        },
                    })
                    continue
                }

                const transcriptSegments = extractTranscriptSegmentsForMetadata(
                    languageData.transcript ??
                        languageData.transcriptJson ??
                        languageData.transcript_json ??
                        languageData.segments,
                )
                const summary =
                    typeof languageData.summary === 'string'
                        ? languageData.summary
                        : typeof languageData.summaryText === 'string'
                          ? languageData.summaryText
                          : typeof languageData.summary_text === 'string'
                            ? languageData.summary_text
                            : null

                let mergedAny = false
                if (transcriptSegments) {
                    transcriptByLanguage[languageKey] = transcriptSegments
                    mergedAny = true
                }
                if (summary && summary.trim().length > 0) {
                    summaryByLanguage[languageKey] = summary
                    mergedAny = true
                }
                if (!mergedAny) {
                    addWarningToState(state, {
                        code: 'YOUTUBE_SHAREDDATA_LANGUAGE_MALFORMED',
                        message:
                            'Skipping sharedData YouTube language doc because transcript and summary are missing or malformed.',
                        details: {
                            externalId: legacyId,
                            language: languageKey,
                            path: languageDoc.path,
                        },
                    })
                }
            }

            mergedMetadata.transcript = transcriptByLanguage
            mergedMetadata.summary = summaryByLanguage
        }

        contentRows.push({
            id: newContentId,
            type,
            user_id: EXTERNAL_CONTENT_TYPES.has(type) ? null : userId,
            external_id: legacyId,
            created_at: toIso(raw.createdAt, contentDoc.createTime),
            updated_at: toIso(raw.updatedAt, contentDoc.updateTime),
            metadata: cleanObject(mergedMetadata),
        })
        libraryRows.push({
            id: newLibraryId,
            user_id: userId,
            content_id: newContentId,
            created_at: toIso(raw.createdAt, contentDoc.createTime),
        })
        const rawTagIds =
            (Array.isArray(raw.tagIds) && raw.tagIds) ||
            (Array.isArray(raw.tag_ids) && raw.tag_ids) ||
            []
        for (const legacyTagId of rawTagIds) {
            if (typeof legacyTagId !== 'string') continue
            const tagId = await mapTagIdDeterministic(userId, legacyTagId)
            relationRows.push({
                user_library_id: newLibraryId,
                tag_id: tagId,
            })
            tagIdsForValidation.push(tagId)
        }

        if (type === 'annotation') {
            const selectorsRaw = raw.selectors
            if (selectorsRaw && typeof selectorsRaw === 'object') {
                const selectorEntries: Array<{
                    selectorLegacyId: string
                    selectorObj: Record<string, unknown>
                    selectorType: string
                    targetLegacyId: string | null
                    imageLegacyId: string | null
                }> = []
                for (const [selectorKey, selectorValue] of Object.entries(
                    selectorsRaw as Record<string, unknown>,
                )) {
                    if (!selectorValue || typeof selectorValue !== 'object') {
                        continue
                    }
                    const selectorObj = selectorValue as Record<string, unknown>
                    const selectorLegacyId =
                        (typeof selectorObj.selectorId === 'string' &&
                            selectorObj.selectorId) ||
                        (typeof selectorObj.id === 'string' &&
                            selectorObj.id) ||
                        selectorKey
                    const selectorType = selectorTypeFromRaw(selectorObj)
                    const targetLegacyId =
                        selectorTargetLegacyIdFromRaw(selectorObj)
                    const imageLegacyId =
                        selectorImageLegacyIdFromRaw(selectorObj)
                    selectorEntries.push({
                        selectorLegacyId,
                        selectorObj,
                        selectorType,
                        targetLegacyId,
                        imageLegacyId,
                    })
                }
                const selectorTargetLookupEntries = selectorEntries.flatMap(
                    (entry) => {
                        if (!entry.targetLegacyId) {
                            return []
                        }
                        const typeHint = selectorTargetTypeHint(
                            entry.selectorType,
                        )
                        if (typeHint) {
                            return [
                                { legacyId: entry.targetLegacyId, typeHint },
                                { legacyId: entry.targetLegacyId },
                            ]
                        }
                        return [{ legacyId: entry.targetLegacyId }]
                    },
                )
                const selectorImageLookupEntries = selectorEntries.flatMap(
                    (entry) => {
                        if (!entry.imageLegacyId) {
                            return []
                        }
                        return [
                            {
                                legacyId: entry.imageLegacyId,
                                typeHint: 'image' as const,
                            },
                            { legacyId: entry.imageLegacyId },
                        ]
                    },
                )
                const resolvedSelectorTargetLibraryIds =
                    selectorTargetLookupEntries.length > 0
                        ? await resolveLibraryIdsForLegacyEntries(
                              deps,
                              userId,
                              selectorTargetLookupEntries,
                          )
                        : new Map<string, string>()
                const resolvedSelectorImageLibraryIds =
                    selectorImageLookupEntries.length > 0
                        ? await resolveLibraryIdsForLegacyEntries(
                              deps,
                              userId,
                              selectorImageLookupEntries,
                          )
                        : new Map<string, string>()
                for (const {
                    selectorLegacyId,
                    selectorObj,
                    selectorType,
                    targetLegacyId,
                    imageLegacyId,
                } of selectorEntries) {
                    const mappedData = mapObjectKeysToSnake(
                        selectorObj,
                    ) as Record<string, unknown>
                    const normalizedSelectorType =
                        (typeof mappedData.selector_type === 'string' &&
                            mappedData.selector_type) ||
                        selectorType
                    delete mappedData.selector_id
                    delete mappedData.id
                    delete mappedData.content_id
                    delete mappedData.target_id
                    delete mappedData.type
                    if (targetLegacyId) {
                        const targetTypeHint = selectorTargetTypeHint(
                            normalizedSelectorType,
                        )
                        const resolvedTargetLibraryId =
                            resolveLibraryIdFromLegacyLookup(
                                resolvedSelectorTargetLibraryIds,
                                {
                                    legacyId: targetLegacyId,
                                    typeHint: targetTypeHint,
                                },
                            ) ??
                            (await (targetTypeHint
                                ? mapLibraryIdByTypeDeterministic(
                                      userId,
                                      targetLegacyId,
                                      targetTypeHint,
                                  )
                                : mapLibraryIdDeterministic(
                                      userId,
                                      targetLegacyId,
                                  )))
                        mappedData.target_id = resolvedTargetLibraryId
                    }
                    if (imageLegacyId) {
                        const resolvedImageLibraryId =
                            resolveLibraryIdFromLegacyLookup(
                                resolvedSelectorImageLibraryIds,
                                { legacyId: imageLegacyId, typeHint: 'image' },
                            ) ??
                            (await mapLibraryIdByTypeDeterministic(
                                userId,
                                imageLegacyId,
                                'image',
                            ))
                        mappedData.image_id = resolvedImageLibraryId
                    }
                    const selectorContentId = await mapContentIdDeterministic(
                        userId,
                        selectorLegacyId,
                    )
                    const selectorLibraryId =
                        await mapLibraryIdByTypeDeterministic(
                            userId,
                            selectorLegacyId,
                            'selector',
                        )
                    const createdAtIso = toIso(
                        raw.createdAt,
                        contentDoc.createTime,
                    )
                    const updatedAtIso = toIso(
                        raw.updatedAt,
                        contentDoc.updateTime,
                    )
                    contentRows.push({
                        id: selectorContentId,
                        type: 'selector',
                        user_id: userId,
                        external_id: selectorLegacyId,
                        created_at: createdAtIso,
                        updated_at: updatedAtIso,
                        metadata: cleanObject({
                            selector_type: normalizedSelectorType,
                            ...mappedData,
                        }),
                    })
                    libraryRows.push({
                        id: selectorLibraryId,
                        user_id: userId,
                        content_id: selectorContentId,
                        created_at: createdAtIso,
                    })
                }
            }
        }
    }

    let persistedContentCount = contentRows.length
    if (!state.dryRun && contentRows.length > 0) {
        const { rowsToUpsert, skippedExistingIds } =
            await filterNewContentRowsById(deps, contentRows)
        if (skippedExistingIds.length > 0) {
            addWarningToState(state, {
                code: 'CONTENT_ENTITY_UPSERT_SKIPPED_EXISTING_ID',
                message:
                    'Skipping content_entities upsert for IDs that already exist with conflicting identity fields; proceeding with user_content_entities linkage.',
                details: {
                    skippedCount: skippedExistingIds.length,
                },
            })
        }
        persistedContentCount = rowsToUpsert.length
        if (rowsToUpsert.length > 0) {
            const { error } = await deps.db
                .from('content_entities')
                .upsert(await offloadContentRowBodies(deps, rowsToUpsert), {
                    onConflict: 'id',
                })
            if (error) throw error
        }
    }
    if (!state.dryRun && libraryRows.length > 0) {
        const { error: bulkError } = await deps.db
            .from('user_content_entities')
            .upsert(libraryRows, { onConflict: 'id' })
        if (bulkError) {
            addWarningToState(state, {
                code: 'LIBRARY_UPSERT_FALLBACK_ROW_BY_ROW',
                message:
                    'Bulk user_content_entities upsert failed during content phase; retrying row-by-row.',
                details: {
                    reason: bulkError.message,
                    rowCount: libraryRows.length,
                },
            })
            for (const row of libraryRows) {
                const { error: rowError } = await deps.db
                    .from('user_content_entities')
                    .upsert(row, { onConflict: 'id' })
                if (!rowError) {
                    continue
                }
                if (isUserContentEntityUserContentConflict(rowError)) {
                    addWarningToState(state, {
                        code: 'LIBRARY_UPSERT_SKIPPED_EXISTING_USER_CONTENT',
                        message:
                            'Skipping user_content_entities row because user_id/content_id mapping already exists with a different library id.',
                        details: {
                            row,
                        },
                    })
                    continue
                }
                throw rowError
            }
        }
    }

    if (!state.dryRun && relationRows.length > 0) {
        const [existingTagIds, existingLibraryIds] = await Promise.all([
            fetchExistingTagIds(deps, userId, tagIdsForValidation),
            fetchExistingLibraryIds(
                deps,
                userId,
                relationRows.map((row) => row.user_library_id),
            ),
        ])
        const filtered = relationRows.filter((row) => {
            if (!existingLibraryIds.has(row.user_library_id)) {
                addWarningToState(state, {
                    code: 'TAG_RELATION_SKIPPED',
                    message:
                        'Skipping tag relation due to missing library mapping in user_content_entities',
                    details: row,
                })
                return false
            }
            if (existingTagIds.has(row.tag_id)) return true
            addWarningToState(state, {
                code: 'TAG_RELATION_SKIPPED',
                message:
                    'Skipping tag relation due to missing tag mapping in user_tags',
                details: row,
            })
            return false
        })
        if (filtered.length > 0) {
            const { error } = await deps.db
                .from('user_content_entity_tags')
                .upsert(filtered, { onConflict: 'user_library_id,tag_id' })
            if (error) throw error
            state.migratedCounts.user_content_entity_tags += filtered.length
        }
    } else {
        state.migratedCounts.user_content_entity_tags += relationRows.length
    }

    state.firestoreCounts.assets += handledLegacyInlineImageIds.size
    state.migratedCounts.assets += handledLegacyInlineImageIds.size
    state.firestoreCounts.contentEntities += docsForCurrentPass.length
    state.migratedCounts.content_entities += persistedContentCount
    state.migratedCounts.user_content_entities += libraryRows.length
    if (contentPass === 'image') {
        if (page.nextPageToken) {
            state.cursors = {
                ...state.cursors,
                content: page.nextPageToken,
                contentImage: page.nextPageToken,
                contentPass: 'image',
            }
            return
        }

        state.cursors = {
            ...state.cursors,
            content: null,
            contentImage: null,
            contentNonAnnotation: null,
            contentAnnotation: null,
            contentPass: 'non-annotation-non-image',
        }
        return
    }

    if (contentPass === 'non-annotation-non-image') {
        if (page.nextPageToken) {
            state.cursors = {
                ...state.cursors,
                content: page.nextPageToken,
                contentNonAnnotation: page.nextPageToken,
                contentPass: 'non-annotation-non-image',
            }
            return
        }

        // Ensure annotations are always migrated last within content phase.
        state.cursors = {
            ...state.cursors,
            content: null,
            contentImage: null,
            contentNonAnnotation: null,
            contentAnnotation: null,
            contentPass: 'annotation',
        }
        return
    }

    state.cursors = {
        ...state.cursors,
        content: page.nextPageToken,
        contentAnnotation: page.nextPageToken,
        contentPass: 'annotation',
    }
    if (!page.nextPageToken) {
        advancePhase(state, 'threads')
    }
}

async function stepThreadsPhase(
    deps: WrapperDeps,
    firestore: FirestoreClientLike,
    state: MigrationState,
    userId: string,
    pageSize: number,
): Promise<void> {
    const page = await firestore.listCollectionDocsPage(
        `users/${state.legacyFirebaseUid}/aiChatThreads`,
        {
            pageSize,
            pageToken: state.cursors?.threads ?? null,
        },
    )
    const unsavedContentRows: Record<string, unknown>[] = []
    const unsavedLibraryRows: Record<string, unknown>[] = []
    const selectorContentRows: Record<string, unknown>[] = []
    const selectorLibraryRows: Record<string, unknown>[] = []
    const threadContentRows: Record<string, unknown>[] = []
    const threadLibraryRows: Record<string, unknown>[] = []
    const referenceRows: Array<{
        source_library_id: string
        target_library_id: string
        debug_thread_id: string
    }> = []
    const messageCountByThreadId = new Map<string, number>()
    let migratedThreadCount = 0

    for (const threadDoc of page.docs) {
        try {
            const threadData = threadDoc.data
            let messagesDocs: Awaited<
                ReturnType<FirestoreClientLike['listCollectionDocs']>
            > | null = null
            const includeByParentTimestamp = shouldIncludeDocByWindow(
                state,
                threadDoc,
            )
            let includeByChildTimestamp = false
            if (state.mode === 'delta' && !includeByParentTimestamp) {
                messagesDocs = await firestore.listCollectionDocs(
                    `users/${state.legacyFirebaseUid}/aiChatThreads/${threadDoc.id}/messages`,
                )
                includeByChildTimestamp = messagesDocs.some((messageDoc) =>
                    shouldIncludeDocByWindow(state, messageDoc),
                )
            }
            if (!includeByParentTimestamp && !includeByChildTimestamp) {
                continue
            }
            migratedThreadCount += 1
            const threadContentId = await mapContentIdByTypeDeterministic(
                userId,
                threadDoc.id,
                'chatThread',
            )
            const fallbackThreadLibraryId =
                await mapLibraryIdByTypeDeterministic(
                    userId,
                    threadDoc.id,
                    'chatThread',
                )
            const resolvedThreadLibraryIds =
                await resolveLibraryIdsForLegacyEntries(deps, userId, [
                    { legacyId: threadDoc.id, typeHint: 'chatThread' },
                    { legacyId: threadContentId, typeHint: 'chatThread' },
                    { legacyId: threadContentId },
                ])
            const threadLibraryId =
                resolvedThreadLibraryIds.get(
                    legacyLookupKey({
                        legacyId: threadDoc.id,
                        typeHint: 'chatThread',
                    }),
                ) ??
                resolvedThreadLibraryIds.get(
                    legacyLookupKey({
                        legacyId: threadContentId,
                        typeHint: 'chatThread',
                    }),
                ) ??
                resolvedThreadLibraryIds.get(
                    legacyLookupKey({ legacyId: threadContentId }),
                ) ??
                fallbackThreadLibraryId

            if (!messagesDocs) {
                messagesDocs = await firestore.listCollectionDocs(
                    `users/${state.legacyFirebaseUid}/aiChatThreads/${threadDoc.id}/messages`,
                )
            }
            const sortedMessages = [...messagesDocs].sort((a, b) => {
                const aTime = Number(
                    (a.data.createdAt as number | undefined) ??
                        Date.parse(a.createTime ?? ''),
                )
                const bTime = Number(
                    (b.data.createdAt as number | undefined) ??
                        Date.parse(b.createTime ?? ''),
                )
                return aTime - bTime
            })
            messageCountByThreadId.set(threadDoc.id, sortedMessages.length)

            const allSelectors: Array<{
                selectorId: string
                selectorData: Record<string, unknown>
                type: string
                contentId: string
                imageLegacyId: string | null
            }> = []
            const processedSelectorIds = new Set<string>()
            const allReferenceContentIds = new Set<string>()
            const allEditorReferenceIds = new Set<string>()
            const allUnsavedReferences: Array<{
                legacyId: string
                data: Record<string, unknown>
            }> = []
            const llmReferenceEntries: Array<{
                legacyId: string
                indexNum: number
            }> = []
            const pageSegmentContentIds: string[] = []

            for (const messageDoc of sortedMessages) {
                const msgData = messageDoc.data

                const selectors = msgData.selectors as
                    | Record<string, Record<string, unknown>>
                    | undefined
                if (selectors && typeof selectors === 'object') {
                    for (const [key, selectorValue] of Object.entries(
                        selectors,
                    )) {
                        if (!selectorValue || typeof selectorValue !== 'object')
                            continue
                        const selectorObj = selectorValue as Record<
                            string,
                            unknown
                        >
                        const selectorId =
                            (typeof selectorObj.selectorId === 'string' &&
                                selectorObj.selectorId) ||
                            (typeof selectorObj.id === 'string' &&
                                selectorObj.id) ||
                            key
                        const selectorType = selectorTypeFromRaw(selectorObj)
                        const contentId =
                            selectorTargetLegacyIdFromRaw(selectorObj) ?? ''
                        const imageLegacyId =
                            selectorImageLegacyIdFromRaw(selectorObj)
                        allSelectors.push({
                            selectorId,
                            selectorData: selectorObj,
                            type: selectorType,
                            contentId,
                            imageLegacyId,
                        })
                        processedSelectorIds.add(selectorId)
                        if (selectorType === 'page-segment' && contentId) {
                            pageSegmentContentIds.push(contentId)
                        }
                    }
                }

                const llmReferences = msgData.llmReferences as
                    | Record<string, Record<string, unknown>>
                    | undefined
                if (llmReferences && typeof llmReferences === 'object') {
                    for (const [indexStr, refValue] of Object.entries(
                        llmReferences,
                    )) {
                        if (!refValue || typeof refValue !== 'object') continue
                        const refObj = refValue as Record<string, unknown>
                        const refId =
                            normalizePotentialImageLegacyReferenceId(
                                refObj.id,
                            ) ?? ''
                        if (!refId) continue
                        const indexNum = parseInt(indexStr, 10)
                        if (!isNaN(indexNum)) {
                            llmReferenceEntries.push({
                                legacyId: refId,
                                indexNum,
                            })
                        }
                    }
                }

                const editorReferenceIds =
                    extractMemexReferenceContentIdsFromTiptapJSON(
                        msgData.content,
                    )
                for (const refId of editorReferenceIds) {
                    const normalizedRefId =
                        normalizePotentialImageLegacyReferenceId(refId)
                    if (!normalizedRefId) continue
                    allEditorReferenceIds.add(normalizedRefId)
                }

                const refContentIds = msgData.referenceContentIds as
                    | string[]
                    | undefined
                if (Array.isArray(refContentIds)) {
                    for (const rcId of refContentIds) {
                        const normalizedRcId =
                            normalizePotentialImageLegacyReferenceId(rcId)
                        if (!normalizedRcId) continue
                        allReferenceContentIds.add(normalizedRcId)
                    }
                }

                const unsavedRefs =
                    msgData.unsavedContentReferences ??
                    msgData.unsaved_content_references ??
                    msgData.unsavedReferences
                if (unsavedRefs != null && typeof unsavedRefs === 'object') {
                    const pushUnsavedReference = (
                        raw: unknown,
                        entryKey?: string,
                    ): void => {
                        if (!raw || typeof raw !== 'object') {
                            addWarningToState(state, {
                                code: 'THREAD_UNSAVED_REFERENCE_SKIPPED',
                                message:
                                    'Skipping unsaved content reference because entry is not an object',
                                details: {
                                    threadId: threadDoc.id,
                                    messageId: messageDoc.id,
                                    entryKey: entryKey ?? null,
                                },
                            })
                            return
                        }
                        const refObj = raw as Record<string, unknown>
                        const legacyId =
                            typeof refObj.id === 'string'
                                ? refObj.id.trim()
                                : ''
                        if (!legacyId) {
                            addWarningToState(state, {
                                code: 'THREAD_UNSAVED_REFERENCE_SKIPPED',
                                message:
                                    'Skipping unsaved content reference because id is missing or empty',
                                details: {
                                    threadId: threadDoc.id,
                                    messageId: messageDoc.id,
                                    entryKey: entryKey ?? null,
                                },
                            })
                            return
                        }
                        allUnsavedReferences.push({ legacyId, data: refObj })
                    }

                    if (Array.isArray(unsavedRefs)) {
                        for (const ref of unsavedRefs) {
                            pushUnsavedReference(ref)
                        }
                    } else {
                        for (const [key, ref] of Object.entries(unsavedRefs)) {
                            pushUnsavedReference(ref, key)
                        }
                    }
                } else if (unsavedRefs != null) {
                    addWarningToState(state, {
                        code: 'THREAD_UNSAVED_REFERENCE_SKIPPED',
                        message:
                            'Skipping unsaved content references because container is not an object',
                        details: {
                            threadId: threadDoc.id,
                            messageId: messageDoc.id,
                        },
                    })
                }
            }

            const linkedLegacyContentId =
                normalizePotentialImageLegacyReferenceId(
                    threadData.contentId,
                ) ||
                normalizePotentialImageLegacyReferenceId(
                    threadData.content_id,
                ) ||
                null
            const referenceLookupEntries: LegacyLibraryLookup[] = []
            const selectorIds = [
                ...new Set(
                    allSelectors
                        .map((entry) => entry.selectorId)
                        .filter((selectorId) => selectorId.trim() !== ''),
                ),
            ]
            for (const selectorId of selectorIds) {
                const selectorContentEntityId = await mapContentIdDeterministic(
                    userId,
                    selectorId,
                )
                referenceLookupEntries.push({
                    legacyId: selectorId,
                    typeHint: 'selector',
                })
                referenceLookupEntries.push({ legacyId: selectorId })
                referenceLookupEntries.push({
                    legacyId: selectorContentEntityId,
                    typeHint: 'selector',
                })
                referenceLookupEntries.push({
                    legacyId: selectorContentEntityId,
                })
            }
            for (const { contentId, type } of allSelectors) {
                if (!contentId) continue
                const targetTypeHint = selectorTargetTypeHint(type)
                if (targetTypeHint) {
                    referenceLookupEntries.push({
                        legacyId: contentId,
                        typeHint: targetTypeHint,
                    })
                }
                referenceLookupEntries.push({ legacyId: contentId })
            }
            for (const { imageLegacyId } of allSelectors) {
                if (!imageLegacyId) continue
                referenceLookupEntries.push({
                    legacyId: imageLegacyId,
                    typeHint: 'image',
                })
                referenceLookupEntries.push({ legacyId: imageLegacyId })
            }
            for (const { legacyId, data } of allUnsavedReferences) {
                const contentType = normalizeContentType(data.type)
                referenceLookupEntries.push({ legacyId })
                referenceLookupEntries.push({ legacyId, typeHint: contentType })
            }
            for (const rcId of allReferenceContentIds) {
                if (processedSelectorIds.has(rcId)) continue
                referenceLookupEntries.push({ legacyId: rcId })
            }
            for (const { legacyId } of llmReferenceEntries) {
                referenceLookupEntries.push({ legacyId })
            }
            for (const legacyId of allEditorReferenceIds) {
                referenceLookupEntries.push({ legacyId })
                if (processedSelectorIds.has(legacyId)) {
                    referenceLookupEntries.push({
                        legacyId,
                        typeHint: 'selector',
                    })
                }
            }
            if (linkedLegacyContentId) {
                referenceLookupEntries.push({ legacyId: linkedLegacyContentId })
            }
            const resolvedLibraryIdsByLegacy =
                await resolveLibraryIdsForLegacyEntries(
                    deps,
                    userId,
                    referenceLookupEntries,
                )
            const selectorLibraryIdBySelectorId = new Map<string, string>()
            const selectorLibraryIdBySelectorContentId = new Map<
                string,
                string
            >()
            for (const selectorId of selectorIds) {
                const selectorContentEntityId = await mapContentIdDeterministic(
                    userId,
                    selectorId,
                )
                const existingSelectorLibraryId =
                    resolvedLibraryIdsByLegacy.get(
                        legacyLookupKey({
                            legacyId: selectorId,
                            typeHint: 'selector',
                        }),
                    ) ??
                    resolvedLibraryIdsByLegacy.get(
                        legacyLookupKey({ legacyId: selectorId }),
                    ) ??
                    resolvedLibraryIdsByLegacy.get(
                        legacyLookupKey({
                            legacyId: selectorContentEntityId,
                            typeHint: 'selector',
                        }),
                    ) ??
                    resolvedLibraryIdsByLegacy.get(
                        legacyLookupKey({ legacyId: selectorContentEntityId }),
                    ) ??
                    null
                const selectorLibraryId =
                    existingSelectorLibraryId ??
                    (await mapLibraryIdByTypeDeterministic(
                        userId,
                        selectorId,
                        'selector',
                    ))
                selectorLibraryIdBySelectorId.set(selectorId, selectorLibraryId)
                selectorLibraryIdBySelectorContentId.set(
                    selectorContentEntityId,
                    selectorLibraryId,
                )
                resolvedLibraryIdsByLegacy.set(
                    legacyLookupKey({ legacyId: selectorId }),
                    selectorLibraryId,
                )
                resolvedLibraryIdsByLegacy.set(
                    legacyLookupKey({
                        legacyId: selectorId,
                        typeHint: 'selector',
                    }),
                    selectorLibraryId,
                )
                resolvedLibraryIdsByLegacy.set(
                    legacyLookupKey({ legacyId: selectorContentEntityId }),
                    selectorLibraryId,
                )
                resolvedLibraryIdsByLegacy.set(
                    legacyLookupKey({
                        legacyId: selectorContentEntityId,
                        typeHint: 'selector',
                    }),
                    selectorLibraryId,
                )
            }
            const resolveTargetLibraryId = (legacyId: string): string | null =>
                resolvedLibraryIdsByLegacy.get(legacyLookupKey({ legacyId })) ??
                null

            const pageSegmentExternalIds = new Map<string, string>()
            if (pageSegmentContentIds.length > 0) {
                const uniqueContentIds = [...new Set(pageSegmentContentIds)]
                const mappedPairs = await Promise.all(
                    uniqueContentIds.map(async (cid) => ({
                        legacy: cid,
                        mapped: await mapContentIdDeterministic(userId, cid),
                    })),
                )
                const mappedById = new Map(
                    mappedPairs.map((entry) => [entry.mapped, entry.legacy]),
                )
                const mappedIds = mappedPairs.map((m) => m.mapped)
                for (const idsChunk of chunkValues(
                    mappedIds,
                    IN_QUERY_CHUNK_SIZE,
                )) {
                    const { data: docs, error } = await deps.db
                        .from('content_entities')
                        .select('id, external_id')
                        .in('id', idsChunk)
                    if (error) throw error
                    if (docs) {
                        for (const doc of docs) {
                            const legacyId = mappedById.get(String(doc.id))
                            if (legacyId && doc.external_id) {
                                pageSegmentExternalIds.set(
                                    legacyId,
                                    doc.external_id,
                                )
                            }
                        }
                    }
                }
            }

            const threadCreatedAt = toIso(
                threadData.createdAt,
                threadDoc.createTime,
            )
            const threadUpdatedAt = toIso(
                threadData.updatedAt,
                threadDoc.updateTime,
            )

            // -- Step 1: Build rows for unsaved content targets --
            for (const {
                legacyId,
                data: unsavedData,
            } of allUnsavedReferences) {
                const contentType = normalizeContentType(unsavedData.type)
                const unsavedContentId = await mapContentIdByTypeDeterministic(
                    userId,
                    legacyId,
                    contentType,
                )
                const unsavedLibraryId = await mapLibraryIdByTypeDeterministic(
                    userId,
                    legacyId,
                    contentType,
                )
                const metadata = normalizeContentMetadata(unsavedData)
                const nowIso = new Date().toISOString()

                unsavedContentRows.push({
                    id: unsavedContentId,
                    type: contentType,
                    user_id: EXTERNAL_CONTENT_TYPES.has(contentType)
                        ? null
                        : userId,
                    external_id: legacyId,
                    created_at: nowIso,
                    updated_at: nowIso,
                    metadata: cleanObject(metadata),
                })

                unsavedLibraryRows.push({
                    id: unsavedLibraryId,
                    user_id: userId,
                    content_id: unsavedContentId,
                    created_at: nowIso,
                })

                referenceRows.push({
                    source_library_id: threadLibraryId,
                    target_library_id: unsavedLibraryId,
                    debug_thread_id: threadDoc.id,
                })
                resolvedLibraryIdsByLegacy.set(
                    legacyLookupKey({ legacyId }),
                    unsavedLibraryId,
                )
                resolvedLibraryIdsByLegacy.set(
                    legacyLookupKey({ legacyId, typeHint: contentType }),
                    unsavedLibraryId,
                )
            }

            for (const {
                selectorId,
                selectorData,
                type,
                contentId,
                imageLegacyId,
            } of allSelectors) {
                const selectorContentEntityId = await mapContentIdDeterministic(
                    userId,
                    selectorId,
                )
                const selectorLibraryId =
                    selectorLibraryIdBySelectorId.get(selectorId) ??
                    selectorLibraryIdBySelectorContentId.get(
                        selectorContentEntityId,
                    ) ??
                    (await mapLibraryIdByTypeDeterministic(
                        userId,
                        selectorId,
                        'selector',
                    ))

                let externalId = selectorId
                if (type === 'page-segment' && contentId) {
                    externalId =
                        pageSegmentExternalIds.get(contentId) ?? selectorId
                } else if (type === 'youtube-segment' && contentId) {
                    externalId = contentId
                }

                // Build selector metadata
                const mappedData = mapObjectKeysToSnake(selectorData) as Record<
                    string,
                    unknown
                >
                delete mappedData.selector_id
                delete mappedData.id
                delete mappedData.content_id
                delete mappedData.target_id
                delete mappedData.type

                const targetLibraryId = contentId
                    ? (resolveLibraryIdFromLegacyLookup(
                          resolvedLibraryIdsByLegacy,
                          {
                              legacyId: contentId,
                              typeHint: selectorTargetTypeHint(type),
                          },
                      ) ?? resolveTargetLibraryId(contentId))
                    : null
                const selectorTargetType = selectorTargetTypeHint(type)
                const metadataTargetLibraryId = contentId
                    ? (resolveLibraryIdFromLegacyLookup(
                          resolvedLibraryIdsByLegacy,
                          {
                              legacyId: contentId,
                              typeHint: selectorTargetType,
                          },
                      ) ??
                      targetLibraryId ??
                      (await (selectorTargetType
                          ? mapLibraryIdByTypeDeterministic(
                                userId,
                                contentId,
                                selectorTargetType,
                            )
                          : mapLibraryIdDeterministic(userId, contentId))))
                    : null
                if (metadataTargetLibraryId) {
                    mappedData.target_id = metadataTargetLibraryId
                }
                if (imageLegacyId) {
                    const metadataImageLibraryId =
                        resolveLibraryIdFromLegacyLookup(
                            resolvedLibraryIdsByLegacy,
                            { legacyId: imageLegacyId, typeHint: 'image' },
                        ) ??
                        (await mapLibraryIdByTypeDeterministic(
                            userId,
                            imageLegacyId,
                            'image',
                        ))
                    mappedData.image_id = metadataImageLibraryId
                }
                if (contentId && !metadataTargetLibraryId) {
                    addWarningToState(state, {
                        code: 'THREAD_REFERENCE_SKIPPED',
                        message:
                            'Skipping selector target reference due to missing target library row',
                        details: {
                            threadId: threadDoc.id,
                            selectorId,
                            targetLegacyId: contentId,
                        },
                    })
                }

                // Create content_entity for selector
                selectorContentRows.push({
                    id: selectorContentEntityId,
                    type: 'selector',
                    user_id: userId,
                    external_id: externalId,
                    created_at: threadCreatedAt,
                    updated_at: threadUpdatedAt,
                    metadata: cleanObject({
                        selector_type: type,
                        ...mappedData,
                    }),
                })

                // Create user_content_entity for selector
                selectorLibraryRows.push({
                    id: selectorLibraryId,
                    user_id: userId,
                    content_id: selectorContentEntityId,
                    created_at: threadCreatedAt,
                })

                referenceRows.push({
                    source_library_id: threadLibraryId,
                    target_library_id: selectorLibraryId,
                    debug_thread_id: threadDoc.id,
                })

                // Reference: selector (source) → contentId (target)
                if (metadataTargetLibraryId) {
                    referenceRows.push({
                        source_library_id: selectorLibraryId,
                        target_library_id: metadataTargetLibraryId,
                        debug_thread_id: threadDoc.id,
                    })
                }
            }

            for (const rcId of allReferenceContentIds) {
                if (processedSelectorIds.has(rcId)) continue
                const targetLibraryId = resolveTargetLibraryId(rcId)
                if (!targetLibraryId) {
                    addWarningToState(state, {
                        code: 'THREAD_REFERENCE_SKIPPED',
                        message:
                            'Skipping thread reference due to missing target library row',
                        details: { threadId: threadDoc.id, legacyId: rcId },
                    })
                    continue
                }
                referenceRows.push({
                    source_library_id: threadLibraryId,
                    target_library_id: targetLibraryId,
                    debug_thread_id: threadDoc.id,
                })
            }

            // -- Step 3b: Collect rows for direct editor references --
            for (const legacyId of allEditorReferenceIds) {
                const targetLibraryId = resolveTargetLibraryId(legacyId)
                if (!targetLibraryId) {
                    addWarningToState(state, {
                        code: 'THREAD_REFERENCE_SKIPPED',
                        message:
                            'Skipping editor memex-reference due to missing target library row',
                        details: { threadId: threadDoc.id, legacyId },
                    })
                    continue
                }
                referenceRows.push({
                    source_library_id: threadLibraryId,
                    target_library_id: targetLibraryId,
                    debug_thread_id: threadDoc.id,
                })
            }

            for (const { legacyId, indexNum } of llmReferenceEntries) {
                const mappedLibraryId = resolveTargetLibraryId(legacyId)
                if (!mappedLibraryId) {
                    addWarningToState(state, {
                        code: 'THREAD_LLM_REFERENCE_SKIPPED',
                        message:
                            'Skipping llmReferences entry due to missing target library row',
                        details: { threadId: threadDoc.id, legacyId, indexNum },
                    })
                    continue
                }
                referenceRows.push({
                    source_library_id: threadLibraryId,
                    target_library_id: mappedLibraryId,
                    debug_thread_id: threadDoc.id,
                })
                resolvedLibraryIdsByLegacy.set(
                    legacyLookupKey({ legacyId }),
                    mappedLibraryId,
                )
            }

            // -- Step 4: Build cleaned messages (strip selectors + llmReferences) --
            const messages = await Promise.all(
                sortedMessages.map(async (messageDoc) => {
                    const messageData = { ...messageDoc.data }
                    if (messageData.content != null) {
                        messageData.content =
                            await rewriteProseMirrorReferenceIds({
                                value: messageData.content,
                                userId,
                                resolveLibraryId: (legacyId) =>
                                    resolveTargetLibraryId(legacyId),
                                unresolvedReferenceIdPolicy: 'keep-legacy-id',
                            })
                    }
                    delete messageData.selectors
                    delete messageData.llmReferences
                    return messageData
                }),
            )

            // -- Step 5: Build thread content entity --
            threadContentRows.push({
                id: threadContentId,
                type: 'chatThread',
                user_id: userId,
                external_id: threadDoc.id,
                created_at: threadCreatedAt,
                updated_at: threadUpdatedAt,
                metadata: cleanObject({
                    title:
                        typeof threadData.title === 'string'
                            ? threadData.title
                            : 'Untitled Chat',
                    messages,
                }),
            })

            threadLibraryRows.push({
                id: threadLibraryId,
                user_id: userId,
                content_id: threadContentId,
                created_at: threadCreatedAt,
            })
            if (linkedLegacyContentId) {
                const targetLibraryId = resolveTargetLibraryId(
                    linkedLegacyContentId,
                )
                if (!targetLibraryId) {
                    addWarningToState(state, {
                        code: 'THREAD_REFERENCE_SKIPPED',
                        message:
                            'Skipping thread linked-content reference due to missing target library row',
                        details: {
                            threadId: threadDoc.id,
                            legacyId: linkedLegacyContentId,
                        },
                    })
                } else {
                    referenceRows.push({
                        source_library_id: threadLibraryId,
                        target_library_id: targetLibraryId,
                        debug_thread_id: threadDoc.id,
                    })
                }
            }
        } catch (error) {
            addWarningToState(state, {
                code: 'THREAD_DOC_SKIPPED',
                message: `Skipping chat thread due to processing error: ${serializeErrorForState(
                    error,
                )}`,
                details: { threadId: threadDoc.id },
            })
        }
    }

    const dedupeRowsById = (
        rows: Record<string, unknown>[],
    ): Record<string, unknown>[] => [
        ...new Map(rows.map((row) => [String(row.id), row])).values(),
    ]
    const dedupedUnsavedContentRows = dedupeRowsById(unsavedContentRows)
    const dedupedSelectorContentRows = dedupeRowsById(selectorContentRows)
    const dedupedThreadContentRows = dedupeRowsById(threadContentRows)
    const dedupedUnsavedLibraryRows = dedupeRowsById(unsavedLibraryRows)
    const dedupedSelectorLibraryRows = dedupeRowsById(selectorLibraryRows)
    const dedupedThreadLibraryRows = dedupeRowsById(threadLibraryRows)
    const dedupedContentRows = [
        ...dedupedUnsavedContentRows,
        ...dedupedSelectorContentRows,
        ...dedupedThreadContentRows,
    ]
    const dedupedLibraryRows = [
        ...dedupedUnsavedLibraryRows,
        ...dedupedSelectorLibraryRows,
        ...dedupedThreadLibraryRows,
    ]
    const dedupedReferenceRows = [
        ...new Map(
            referenceRows.map((row) => [
                `${row.source_library_id}|${row.target_library_id}`,
                row,
            ]),
        ).values(),
    ]
    const {
        rowsToUpsert: dedupedContentRowsToUpsert,
        skippedExistingIds: skippedThreadContentExistingIds,
    } = !state.dryRun
        ? await filterNewContentRowsById(deps, dedupedContentRows)
        : {
              rowsToUpsert: dedupedContentRows,
              skippedExistingIds: [] as string[],
          }
    if (skippedThreadContentExistingIds.length > 0) {
        addWarningToState(state, {
            code: 'THREAD_CONTENT_UPSERT_SKIPPED_EXISTING_ID',
            message:
                'Skipping thread content_entities upsert for IDs that already exist with conflicting identity fields; proceeding with user_content_entities linkage.',
            details: { skippedCount: skippedThreadContentExistingIds.length },
        })
    }

    const upsertableContentIds = new Set(
        dedupedContentRowsToUpsert.map((row) => String(row.id)),
    )
    const unsavedContentRowsToUpsert = dedupedUnsavedContentRows.filter((row) =>
        upsertableContentIds.has(String(row.id)),
    )
    const selectorContentRowsToUpsert = dedupedSelectorContentRows.filter(
        (row) => upsertableContentIds.has(String(row.id)),
    )
    const threadContentRowsToUpsert = dedupedThreadContentRows.filter((row) =>
        upsertableContentIds.has(String(row.id)),
    )

    const upsertContentRowsWithFallback = async (
        contentRows: Record<string, unknown>[],
        batchLabel: string,
    ): Promise<number> => {
        if (contentRows.length === 0) return 0
        const rows = await offloadContentRowBodies(deps, contentRows)
        const { error: bulkError } = await deps.db
            .from('content_entities')
            .upsert(rows, { onConflict: 'id' })
        if (!bulkError) {
            return rows.length
        }
        addWarningToState(state, {
            code: 'THREAD_CONTENT_BULK_UPSERT_FAILED',
            message: `Bulk upsert failed for thread content rows (${batchLabel}). Falling back to row-by-row upsert: ${bulkError.message}`,
            details: { rowCount: rows.length, batch: batchLabel },
        })
        let persisted = 0
        for (const row of rows) {
            const { error: rowError } = await deps.db
                .from('content_entities')
                .upsert(row, { onConflict: 'id' })
            if (rowError) {
                throw new Error(
                    `Failed to upsert thread content rows (${batchLabel}): ${rowError.message}`,
                    { cause: rowError },
                )
            }
            persisted += 1
        }
        return persisted
    }

    const upsertLibraryRowsWithFallback = async (
        rows: Record<string, unknown>[],
        batchLabel: string,
    ): Promise<number> => {
        if (rows.length === 0) return 0
        const { error: bulkError } = await deps.db
            .from('user_content_entities')
            .upsert(rows, { onConflict: 'user_id,content_id' })
        if (!bulkError) {
            return rows.length
        }
        addWarningToState(state, {
            code: 'THREAD_LIBRARY_BULK_UPSERT_FAILED',
            message: `Bulk upsert failed for thread library rows (${batchLabel}). Falling back to row-by-row upsert: ${bulkError.message}`,
            details: { rowCount: rows.length, batch: batchLabel },
        })
        let persisted = 0
        for (const row of rows) {
            const { error: rowError } = await deps.db
                .from('user_content_entities')
                .upsert(row, { onConflict: 'user_id,content_id' })
            if (rowError) {
                throw new Error(
                    `Failed to upsert thread library rows (${batchLabel}): ${rowError.message}`,
                    { cause: rowError },
                )
            }
            persisted += 1
        }
        return persisted
    }

    let persistedContentCount = 0
    let persistedLibraryCount = 0
    let persistedReferenceCount = 0

    // Persist order is explicit: unsaved targets -> selectors -> chat threads -> references.
    if (!state.dryRun) {
        persistedContentCount += await upsertContentRowsWithFallback(
            unsavedContentRowsToUpsert,
            'unsavedTargets',
        )
        persistedLibraryCount += await upsertLibraryRowsWithFallback(
            dedupedUnsavedLibraryRows,
            'unsavedTargets',
        )
        persistedContentCount += await upsertContentRowsWithFallback(
            selectorContentRowsToUpsert,
            'selectors',
        )
        persistedLibraryCount += await upsertLibraryRowsWithFallback(
            dedupedSelectorLibraryRows,
            'selectors',
        )
        persistedContentCount += await upsertContentRowsWithFallback(
            threadContentRowsToUpsert,
            'chatThread',
        )
        persistedLibraryCount += await upsertLibraryRowsWithFallback(
            dedupedThreadLibraryRows,
            'chatThread',
        )
    }

    if (!state.dryRun && dedupedReferenceRows.length > 0) {
        const allLibraryIds = dedupedReferenceRows.flatMap((r) => [
            r.source_library_id,
            r.target_library_id,
        ])
        const existing = await fetchExistingLibraryIds(
            deps,
            userId,
            allLibraryIds,
        )
        const filtered = dedupedReferenceRows.filter((row) => {
            const sourceExists = existing.has(row.source_library_id)
            const targetExists = existing.has(row.target_library_id)
            if (sourceExists && targetExists) {
                return true
            }
            const skipDetails = {
                ...row,
                missing_source: !sourceExists,
                missing_target: !targetExists,
                thread_message_count:
                    messageCountByThreadId.get(row.debug_thread_id) ?? null,
            }
            console.warn(
                `[migrate-user-data][threads][THREAD_REFERENCE_SKIPPED] ${JSON.stringify(
                    skipDetails,
                )}`,
            )
            addWarningToState(state, {
                code: 'THREAD_REFERENCE_SKIPPED',
                message:
                    'Skipping thread reference due to missing source or target library row',
                details: skipDetails,
            })
            return false
        })
        if (filtered.length > 0) {
            const insertRows = filtered.map((row) => ({
                user_id: userId,
                source_library_id: row.source_library_id,
                target_library_id: row.target_library_id,
            }))
            const { error: bulkError } = await deps.db
                .from('user_content_entity_references')
                .upsert(insertRows, {
                    onConflict: 'source_library_id,target_library_id',
                })
            if (!bulkError) {
                persistedReferenceCount += insertRows.length
            } else {
                addWarningToState(state, {
                    code: 'THREAD_REFERENCE_BULK_UPSERT_FAILED',
                    message: `Bulk upsert failed for thread reference rows. Falling back to row-by-row upsert: ${bulkError.message}`,
                    details: { rowCount: insertRows.length },
                })
                for (const row of insertRows) {
                    const { error: rowError } = await deps.db
                        .from('user_content_entity_references')
                        .upsert(row, {
                            onConflict: 'source_library_id,target_library_id',
                        })
                    if (rowError) {
                        throw new Error(
                            `Failed to upsert thread references: ${rowError.message}`,
                            { cause: rowError },
                        )
                    }
                    persistedReferenceCount += 1
                }
            }
        }
    } else if (state.dryRun) {
        persistedReferenceCount = dedupedReferenceRows.length
    }

    state.firestoreCounts.aiChatThreads += migratedThreadCount
    state.migratedCounts.content_entities += state.dryRun
        ? dedupedContentRowsToUpsert.length
        : persistedContentCount
    state.migratedCounts.user_content_entities += state.dryRun
        ? dedupedLibraryRows.length
        : persistedLibraryCount
    state.migratedCounts.user_content_entity_references +=
        persistedReferenceCount
    state.cursors = { ...state.cursors, threads: page.nextPageToken }
    if (!page.nextPageToken) {
        advancePhase(state, 'prompts')
    }
}

async function stepPromptsPhase(
    deps: WrapperDeps,
    firestore: FirestoreClientLike,
    state: MigrationState,
    userId: string,
    pageSize: number,
): Promise<void> {
    const page = await firestore.listCollectionDocsPage(
        `users/${state.legacyFirebaseUid}/promptTemplates`,
        {
            pageSize,
            pageToken: state.cursors?.prompts ?? null,
        },
    )
    const docsToMigrate = page.docs.filter((templateDoc) =>
        shouldIncludeDocByWindow(state, templateDoc),
    )
    const rows = await Promise.all(
        docsToMigrate.map(async (templateDoc) => {
            const id = await mapPromptTemplateIdDeterministic(
                userId,
                templateDoc.id,
            )
            return {
                id,
                user_id: userId,
                data: { ...templateDoc.data, id },
                created_at: toIso(
                    templateDoc.data.createdAt,
                    templateDoc.createTime,
                ),
                updated_at: toIso(
                    templateDoc.data.updatedAt,
                    templateDoc.updateTime,
                ),
            }
        }),
    )
    if (!state.dryRun && rows.length > 0) {
        const { error } = await deps.db
            .from('user_prompt_templates')
            .upsert(rows)
        if (error) throw error
    }
    state.firestoreCounts.promptTemplates += docsToMigrate.length
    state.migratedCounts.user_prompt_templates += rows.length
    state.cursors = { ...state.cursors, prompts: page.nextPageToken }
    if (!page.nextPageToken) {
        advancePhase(state, 'relations')
    }
}

async function stepRelationsPhase(
    deps: WrapperDeps,
    firestore: FirestoreClientLike,
    state: MigrationState,
    userId: string,
    pageSize: number,
): Promise<void> {
    const targetContentEntityId = state.targetContentEntityId?.trim()
    const relationContentCursor = state.cursors?.relationContent ?? null
    if (relationContentCursor !== '__done__') {
        const page = await firestore.listCollectionDocsPage(
            `users/${state.legacyFirebaseUid}/contentEntities`,
            {
                pageSize,
                pageToken:
                    relationContentCursor === '__start__'
                        ? null
                        : relationContentCursor,
            },
        )
        const refs: Array<{
            source_library_id: string
            target_library_id: string
        }> = []
        const allLibraryIds: string[] = []
        const docsToMigrate = page.docs.filter((contentDoc) =>
            shouldIncludeDocByWindow(state, contentDoc),
        )
        const filteredDocsToMigrate = targetContentEntityId
            ? docsToMigrate.filter((contentDoc) => {
                  if (contentDoc.id === targetContentEntityId) {
                      return true
                  }
                  const type = normalizeContentType(contentDoc.data.type)
                  if (type !== 'image') {
                      return false
                  }
                  return (
                      parseLegacyImageIdentifier(contentDoc.id).legacyId ===
                      targetContentEntityId
                  )
              })
            : docsToMigrate
        const lookupEntries: LegacyLibraryLookup[] = []
        const selectorTargetLegacyIds = new Set<string>()
        for (const contentDoc of filteredDocsToMigrate) {
            const raw = contentDoc.data
            const type = normalizeContentType(raw.type)
            const sourceLegacyId = normalizeLegacyIdForType(contentDoc.id, type)
            lookupEntries.push({
                legacyId: sourceLegacyId,
                typeHint: type,
            })
            if (type === 'annotation') {
                const rawAnnotationReferenceTargetLegacyIds =
                    (Array.isArray(raw.referenceContentIds) &&
                        raw.referenceContentIds) ||
                    (Array.isArray(raw.reference_content_ids) &&
                        raw.reference_content_ids) ||
                    []
                const annotationReferenceTargetLegacyIds =
                    rawAnnotationReferenceTargetLegacyIds
                        .map((value) =>
                            normalizePotentialImageLegacyReferenceId(value),
                        )
                        .filter((value): value is string => value != null)
                const selectorsRaw = raw.selectors
                if (selectorsRaw && typeof selectorsRaw === 'object') {
                    for (const [selectorKey, selectorValue] of Object.entries(
                        selectorsRaw as Record<string, unknown>,
                    )) {
                        if (
                            !selectorValue ||
                            typeof selectorValue !== 'object'
                        ) {
                            continue
                        }
                        const selectorObj = selectorValue as Record<
                            string,
                            unknown
                        >
                        const selectorLegacyId =
                            (typeof selectorObj.selectorId === 'string' &&
                                selectorObj.selectorId) ||
                            (typeof selectorObj.id === 'string' &&
                                selectorObj.id) ||
                            selectorKey
                        const selectorType = selectorTypeFromRaw(selectorObj)
                        const targetLegacyContentId =
                            selectorTargetLegacyIdFromRaw(
                                selectorObj,
                                sourceLegacyId,
                            ) ?? sourceLegacyId
                        lookupEntries.push({
                            legacyId: selectorLegacyId,
                            typeHint: 'selector',
                        })
                        const targetTypeHint =
                            selectorTargetTypeHint(selectorType)
                        if (targetTypeHint) {
                            lookupEntries.push({
                                legacyId: targetLegacyContentId,
                                typeHint: targetTypeHint,
                            })
                        }
                        lookupEntries.push({ legacyId: targetLegacyContentId })
                        selectorTargetLegacyIds.add(targetLegacyContentId)
                    }
                }
            }
            const rawRefIds =
                (Array.isArray(raw.referenceContentIds) &&
                    raw.referenceContentIds) ||
                (Array.isArray(raw.reference_content_ids) &&
                    raw.reference_content_ids) ||
                []
            for (const targetLegacyId of rawRefIds) {
                const normalizedTargetLegacyId =
                    normalizePotentialImageLegacyReferenceId(targetLegacyId)
                if (!normalizedTargetLegacyId) continue
                lookupEntries.push({ legacyId: normalizedTargetLegacyId })
            }
        }
        const annotationTargetLegacyIds = new Set<string>()
        const selectorTargetLegacyIdsList = [...selectorTargetLegacyIds]
        for (const idsChunk of chunkValues(
            selectorTargetLegacyIdsList,
            IN_QUERY_CHUNK_SIZE,
        )) {
            const { data, error } = await deps.db
                .from('content_entities')
                .select('external_id')
                .eq('type', 'annotation')
                .in('external_id', idsChunk)
            if (error) throw error
            for (const row of data ?? []) {
                if (
                    typeof row.external_id === 'string' &&
                    row.external_id.trim() !== ''
                ) {
                    annotationTargetLegacyIds.add(row.external_id)
                }
            }
        }
        const resolvedLibraryIdsByLegacy =
            await resolveLibraryIdsForLegacyEntries(deps, userId, lookupEntries)
        const resolveLibraryId = (
            legacyId: string,
            typeHint?: string,
        ): string | null =>
            resolvedLibraryIdsByLegacy.get(
                legacyLookupKey({ legacyId, typeHint }),
            ) ??
            resolvedLibraryIdsByLegacy.get(legacyLookupKey({ legacyId })) ??
            null

        for (const contentDoc of filteredDocsToMigrate) {
            const raw = contentDoc.data
            const type = normalizeContentType(raw.type)
            const sourceLegacyId = normalizeLegacyIdForType(contentDoc.id, type)
            const sourceLibraryId = resolveLibraryId(sourceLegacyId, type)
            if (!sourceLibraryId) {
                addWarningToState(state, {
                    code: 'REFERENCE_SKIPPED',
                    message:
                        'Skipping reference source due to missing source library row',
                    details: {
                        legacyId: contentDoc.id,
                        type,
                    },
                })
                continue
            }

            if (type === 'annotation') {
                const rawAnnotationReferenceTargetLegacyIds =
                    (Array.isArray(raw.referenceContentIds) &&
                        raw.referenceContentIds) ||
                    (Array.isArray(raw.reference_content_ids) &&
                        raw.reference_content_ids) ||
                    []
                const annotationReferenceTargetLegacyIds =
                    rawAnnotationReferenceTargetLegacyIds
                        .map((value) =>
                            normalizePotentialImageLegacyReferenceId(value),
                        )
                        .filter((value): value is string => value != null)
                const selectorsRaw = raw.selectors
                if (selectorsRaw && typeof selectorsRaw === 'object') {
                    for (const [selectorKey, selectorValue] of Object.entries(
                        selectorsRaw as Record<string, unknown>,
                    )) {
                        if (
                            !selectorValue ||
                            typeof selectorValue !== 'object'
                        ) {
                            continue
                        }
                        const selectorObj = selectorValue as Record<
                            string,
                            unknown
                        >
                        const selectorLegacyId =
                            (typeof selectorObj.selectorId === 'string' &&
                                selectorObj.selectorId) ||
                            (typeof selectorObj.id === 'string' &&
                                selectorObj.id) ||
                            selectorKey
                        const selectorType = selectorTypeFromRaw(selectorObj)
                        const targetLegacyContentId =
                            selectorTargetLegacyIdFromRaw(
                                selectorObj,
                                sourceLegacyId,
                            ) ?? sourceLegacyId
                        let normalizedTargetLegacyContentId =
                            targetLegacyContentId
                        if (
                            annotationTargetLegacyIds.has(
                                normalizedTargetLegacyContentId,
                            )
                        ) {
                            const fallbackTargetLegacyId =
                                annotationReferenceTargetLegacyIds.find(
                                    (id): id is string =>
                                        typeof id === 'string' &&
                                        id.trim() !== '' &&
                                        !annotationTargetLegacyIds.has(id),
                                )
                            if (fallbackTargetLegacyId) {
                                normalizedTargetLegacyContentId =
                                    fallbackTargetLegacyId
                                addWarningToState(state, {
                                    code: 'ANNOTATION_SELECTOR_TARGET_CORRECTED',
                                    message:
                                        'Selector target pointed to annotation ID; corrected target using annotation referenceContentIds fallback.',
                                    details: {
                                        annotationLegacyId: contentDoc.id,
                                        selectorLegacyId,
                                        originalTargetLegacyContentId:
                                            targetLegacyContentId,
                                        fallbackTargetLegacyId,
                                    },
                                })
                            } else {
                                addWarningToState(state, {
                                    code: 'REFERENCE_SKIPPED',
                                    message:
                                        'Skipping annotation selector relation because selector target points to annotation ID and no fallback target exists.',
                                    details: {
                                        annotationLegacyId: contentDoc.id,
                                        selectorLegacyId,
                                        originalTargetLegacyContentId:
                                            targetLegacyContentId,
                                    },
                                })
                                continue
                            }
                        }
                        const selectorLibraryId = resolveLibraryId(
                            selectorLegacyId,
                            'selector',
                        )
                        const targetLibraryId =
                            resolveLibraryIdFromLegacyLookup(
                                resolvedLibraryIdsByLegacy,
                                {
                                    legacyId: normalizedTargetLegacyContentId,
                                    typeHint:
                                        selectorTargetTypeHint(selectorType),
                                },
                            ) ??
                            resolveLibraryId(normalizedTargetLegacyContentId)
                        if (!selectorLibraryId || !targetLibraryId) {
                            addWarningToState(state, {
                                code: 'REFERENCE_SKIPPED',
                                message:
                                    'Skipping annotation selector relation due to missing selector or target library row',
                                details: {
                                    sourceLegacyId: contentDoc.id,
                                    selectorLegacyId,
                                    targetLegacyContentId:
                                        normalizedTargetLegacyContentId,
                                },
                            })
                            continue
                        }

                        // web/content -> annotation
                        refs.push({
                            source_library_id: targetLibraryId,
                            target_library_id: sourceLibraryId,
                        })
                        // annotation -> selector
                        refs.push({
                            source_library_id: sourceLibraryId,
                            target_library_id: selectorLibraryId,
                        })
                        // selector -> web/content
                        refs.push({
                            source_library_id: selectorLibraryId,
                            target_library_id: targetLibraryId,
                        })
                        allLibraryIds.push(
                            sourceLibraryId,
                            selectorLibraryId,
                            targetLibraryId,
                        )
                    }
                }
            }

            const rawRefIds =
                (Array.isArray(raw.referenceContentIds) &&
                    raw.referenceContentIds) ||
                (Array.isArray(raw.reference_content_ids) &&
                    raw.reference_content_ids) ||
                []
            for (const targetLegacyId of rawRefIds) {
                const normalizedTargetLegacyId =
                    normalizePotentialImageLegacyReferenceId(targetLegacyId)
                if (!normalizedTargetLegacyId) continue
                const targetLibraryId = resolveLibraryId(
                    normalizedTargetLegacyId,
                )
                if (!targetLibraryId) {
                    addWarningToState(state, {
                        code: 'REFERENCE_SKIPPED',
                        message:
                            'Skipping reference due to missing target library row',
                        details: {
                            sourceLegacyId: contentDoc.id,
                            targetLegacyId: normalizedTargetLegacyId,
                        },
                    })
                    continue
                }
                refs.push({
                    source_library_id: sourceLibraryId,
                    target_library_id: targetLibraryId,
                })
                allLibraryIds.push(sourceLibraryId, targetLibraryId)
            }
        }
        if (!state.dryRun && refs.length > 0) {
            const existing = await fetchExistingLibraryIds(
                deps,
                userId,
                allLibraryIds,
            )
            const filtered = refs.filter((row) => {
                if (
                    existing.has(row.source_library_id) &&
                    existing.has(row.target_library_id)
                ) {
                    return true
                }
                addWarningToState(state, {
                    code: 'REFERENCE_SKIPPED',
                    message:
                        'Skipping reference due to missing source or target library row',
                    details: row,
                })
                return false
            })
            if (filtered.length > 0) {
                const deduped = dedupeReferencePairs(filtered)
                const insertRows = deduped.map((row) => ({
                    user_id: userId,
                    source_library_id: row.source_library_id,
                    target_library_id: row.target_library_id,
                }))
                const { error } = await deps.db
                    .from('user_content_entity_references')
                    .upsert(insertRows, {
                        onConflict: 'source_library_id,target_library_id',
                    })
                if (error) throw error
                state.migratedCounts.user_content_entity_references +=
                    insertRows.length
            }
        } else {
            state.migratedCounts.user_content_entity_references +=
                dedupeReferencePairs(refs).length
        }
        state.cursors = {
            ...state.cursors,
            relationContent: page.nextPageToken ?? '__done__',
        }
        if (page.nextPageToken) {
            return
        }
    }

    const relationThreadsCursor = state.cursors?.relationThreads ?? null
    const threadsPage = await firestore.listCollectionDocsPage(
        `users/${state.legacyFirebaseUid}/aiChatThreads`,
        {
            pageSize,
            pageToken:
                relationThreadsCursor === '__start__'
                    ? null
                    : relationThreadsCursor,
        },
    )
    const refs: Array<{
        source_library_id: string
        target_library_id: string
    }> = []
    const allLibraryIds: string[] = []
    const threadsToMigrate = threadsPage.docs.filter((threadDoc) =>
        shouldIncludeDocByWindow(state, threadDoc),
    )
    const threadLookupEntries: LegacyLibraryLookup[] = []
    for (const threadDoc of threadsToMigrate) {
        threadLookupEntries.push({
            legacyId: threadDoc.id,
            typeHint: 'chatThread',
        })
        const threadData = threadDoc.data
        const linkedLegacyContentId =
            normalizePotentialImageLegacyReferenceId(threadData.contentId) ||
            normalizePotentialImageLegacyReferenceId(threadData.content_id) ||
            null
        if (linkedLegacyContentId) {
            threadLookupEntries.push({ legacyId: linkedLegacyContentId })
        }
    }
    const resolvedThreadLibraryIds = await resolveLibraryIdsForLegacyEntries(
        deps,
        userId,
        threadLookupEntries,
    )
    const resolveThreadLibraryId = (
        legacyId: string,
        typeHint?: string,
    ): string | null =>
        resolvedThreadLibraryIds.get(legacyLookupKey({ legacyId, typeHint })) ??
        resolvedThreadLibraryIds.get(legacyLookupKey({ legacyId })) ??
        null

    for (const threadDoc of threadsToMigrate) {
        const threadData = threadDoc.data
        const linkedLegacyContentId =
            normalizePotentialImageLegacyReferenceId(threadData.contentId) ||
            normalizePotentialImageLegacyReferenceId(threadData.content_id) ||
            null
        if (!linkedLegacyContentId) continue
        const sourceLibraryId = resolveThreadLibraryId(
            threadDoc.id,
            'chatThread',
        )
        const targetLibraryId = resolveThreadLibraryId(linkedLegacyContentId)
        if (!sourceLibraryId || !targetLibraryId) {
            addWarningToState(state, {
                code: 'REFERENCE_SKIPPED',
                message:
                    'Skipping thread reference due to missing source or target library row',
                details: {
                    threadLegacyId: threadDoc.id,
                    linkedLegacyContentId,
                },
            })
            continue
        }
        refs.push({
            source_library_id: sourceLibraryId,
            target_library_id: targetLibraryId,
        })
        allLibraryIds.push(sourceLibraryId, targetLibraryId)
    }
    if (!state.dryRun && refs.length > 0) {
        const existing = await fetchExistingLibraryIds(
            deps,
            userId,
            allLibraryIds,
        )
        const filtered = refs.filter((row) => {
            if (
                existing.has(row.source_library_id) &&
                existing.has(row.target_library_id)
            ) {
                return true
            }
            addWarningToState(state, {
                code: 'REFERENCE_SKIPPED',
                message:
                    'Skipping thread reference due to missing source or target library row',
                details: row,
            })
            return false
        })
        if (filtered.length > 0) {
            const deduped = dedupeReferencePairs(filtered)
            const insertRows = deduped.map((row) => ({
                user_id: userId,
                source_library_id: row.source_library_id,
                target_library_id: row.target_library_id,
            }))
            const { error } = await deps.db
                .from('user_content_entity_references')
                .upsert(insertRows, {
                    onConflict: 'source_library_id,target_library_id',
                })
            if (error) throw error
            state.migratedCounts.user_content_entity_references +=
                insertRows.length
        }
    } else {
        state.migratedCounts.user_content_entity_references +=
            dedupeReferencePairs(refs).length
    }
    state.cursors = {
        ...state.cursors,
        relationThreads: threadsPage.nextPageToken,
    }
    if (!threadsPage.nextPageToken) {
        advancePhase(state, 'entitlements')
    }
}

async function stepAssetsPhase(
    deps: WrapperDeps,
    storage: StorageClientLike,
    state: MigrationState,
    userId: string,
    pageSize: number,
): Promise<void> {
    const legacyUid = state.legacyFirebaseUid
    const prefix = `images/${legacyUid}/`
    let page: Awaited<ReturnType<StorageClientLike['listObjects']>>
    try {
        page = await storage.listObjects(prefix, {
            pageSize,
            pageToken: state.cursors?.assets ?? null,
        })
    } catch (error) {
        if (isStorageBucketMissingError(error)) {
            addWarningToState(state, {
                code: 'ASSET_BUCKET_MISSING',
                message:
                    'Skipping asset migration because Firebase Storage bucket was not found for this project.',
            })
            state.cursors = { ...state.cursors, assets: null }
            advancePhase(state, 'content')
            return
        }
        throw error
    }

    const contentRows: Record<string, unknown>[] = []
    const libraryRows: Record<string, unknown>[] = []
    const assetRows: Array<{
        objectName: string
        mappedImageId: string
        extension: string | null
        sourceContentType?: string
        legacyId: string
        contentId: string
        libraryId: string
        updatedAt?: string
    }> = []

    for (const obj of page.objects) {
        const updatedMs = toEpochMs(obj.updated)
        if (!shouldIncludeByTimestampMs(state, updatedMs)) {
            continue
        }
        const originalImageFileName = obj.name.split('/').pop()
        if (!originalImageFileName) continue
        const { legacyId, extension } = parseLegacyImageIdentifier(
            originalImageFileName,
        )
        const contentId = await mapContentIdByTypeDeterministic(
            userId,
            legacyId,
            'image',
        )
        const libraryId = await mapLibraryIdByTypeDeterministic(
            userId,
            legacyId,
            'image',
        )
        assetRows.push({
            objectName: obj.name,
            mappedImageId: contentId,
            extension,
            sourceContentType: obj.contentType,
            legacyId,
            contentId,
            libraryId,
            updatedAt: obj.updated,
        })
    }

    let existingContentIds = new Set<string>()
    let existingLibraryByContentId = new Map<string, string>()
    if (!state.dryRun && assetRows.length > 0) {
        const contentIds = assetRows.map((row) => row.contentId)
        ;[existingContentIds, existingLibraryByContentId] = await Promise.all([
            fetchExistingContentEntityIds(deps, contentIds),
            fetchExistingLibraryByContentId(deps, userId, contentIds),
        ])
    }

    for (const asset of assetRows) {
        state.firestoreCounts.assets++
        const storagePath = `images/${userId}/${asset.mappedImageId}`

        if (!state.dryRun) {
            try {
                const content = await storage.downloadObject(asset.objectName)
                const detectedContentType =
                    normalizeImageMimeType(asset.sourceContentType) ??
                    inferImageMimeTypeFromExtension(asset.extension) ??
                    inferImageMimeTypeFromBytes(content)
                const contentType = detectedContentType ?? 'image/png'
                if (!detectedContentType) {
                    addWarningToState(state, {
                        code: 'ASSET_CONTENT_TYPE_FALLBACK',
                        message: `Falling back to image/png for asset ${asset.objectName} because content type could not be determined.`,
                        details: { path: storagePath },
                    })
                }

                const error = await deps.storage.images
                    .uploadImageAsset({
                        storagePath: storagePath,
                        bytes: content,
                        contentType,
                    })
                    .then(
                        () => null,
                        (uploadError: Error) => uploadError,
                    )

                if (error) {
                    addWarningToState(state, {
                        code: 'ASSET_UPLOAD_FAILED',
                        message: `Failed to upload asset ${asset.objectName}: ${error.message}`,
                        details: { path: storagePath },
                    })
                } else {
                    state.migratedCounts.assets++

                    if (!existingContentIds.has(asset.contentId)) {
                        const updatedAtIso = toIso(asset.updatedAt)
                        contentRows.push({
                            id: asset.contentId,
                            type: 'image',
                            user_id: userId,
                            external_id: asset.legacyId,
                            metadata: { type: 'image' },
                            created_at: updatedAtIso,
                            updated_at: updatedAtIso,
                        })
                        existingContentIds.add(asset.contentId)
                    }

                    const existingLibraryId = existingLibraryByContentId.get(
                        asset.contentId,
                    )
                    if (!existingLibraryId) {
                        libraryRows.push({
                            id: asset.libraryId,
                            user_id: userId,
                            content_id: asset.contentId,
                            created_at: toIso(asset.updatedAt),
                        })
                        existingLibraryByContentId.set(
                            asset.contentId,
                            asset.libraryId,
                        )
                    }
                }
            } catch (err) {
                addWarningToState(state, {
                    code: 'ASSET_MIGRATION_FAILED',
                    message: `Failed to migrate asset ${asset.objectName}: ${
                        err instanceof Error ? err.message : String(err)
                    }`,
                })
            }
        } else {
            state.migratedCounts.assets++
            state.migratedCounts.content_entities++
            state.migratedCounts.user_content_entities++
        }
    }

    if (!state.dryRun && contentRows.length > 0) {
        const { rowsToUpsert, skippedExistingIds } =
            await filterNewContentRowsById(deps, contentRows)
        if (skippedExistingIds.length > 0) {
            addWarningToState(state, {
                code: 'ASSET_CONTENT_UPSERT_SKIPPED_EXISTING_ID',
                message:
                    'Skipping asset content_entities upsert for IDs that already exist with conflicting identity fields; proceeding with user_content_entities linkage.',
                details: { skippedCount: skippedExistingIds.length },
            })
        }
        if (rowsToUpsert.length > 0) {
            const { error } = await deps.db
                .from('content_entities')
                .upsert(await offloadContentRowBodies(deps, rowsToUpsert), {
                    onConflict: 'id',
                })
            if (error) throw error
        }
        state.migratedCounts.content_entities += rowsToUpsert.length
    }

    if (!state.dryRun && libraryRows.length > 0) {
        const { error: bulkError } = await deps.db
            .from('user_content_entities')
            .upsert(libraryRows, { onConflict: 'id' })
        if (bulkError) {
            addWarningToState(state, {
                code: 'ASSET_LIBRARY_UPSERT_FALLBACK_ROW_BY_ROW',
                message:
                    'Bulk user_content_entities upsert failed during assets phase; retrying row-by-row.',
                details: {
                    reason: bulkError.message,
                    rowCount: libraryRows.length,
                },
            })
            for (const row of libraryRows) {
                const { error: rowError } = await deps.db
                    .from('user_content_entities')
                    .upsert(row, { onConflict: 'id' })
                if (!rowError) {
                    continue
                }
                if (isUserContentEntityUserContentConflict(rowError)) {
                    addWarningToState(state, {
                        code: 'ASSET_LIBRARY_UPSERT_SKIPPED_EXISTING_USER_CONTENT',
                        message:
                            'Skipping asset user_content_entities row because user_id/content_id mapping already exists with a different library id.',
                        details: {
                            row,
                        },
                    })
                    continue
                }
                throw rowError
            }
        }
        state.migratedCounts.user_content_entities += libraryRows.length
    }

    state.cursors = { ...state.cursors, assets: page.nextPageToken }
    if (!page.nextPageToken) {
        advancePhase(state, 'content')
    }
}

async function stepEntitlementsPhase(
    deps: WrapperDeps,
    firestore: FirestoreClientLike,
    state: MigrationState,
    userId: string,
): Promise<void> {
    const entitlementsDoc = await firestore.getDocument(
        `users/${state.legacyFirebaseUid}/entitlements/current`,
    )
    const shouldMigrateEntitlements =
        entitlementsDoc?.data &&
        shouldIncludeDocByWindow(state, entitlementsDoc)
    if (shouldMigrateEntitlements && !state.dryRun) {
        const { error } = await deps.db
            .from('user_profiles')
            .update({
                entitlements: entitlementsDoc.data,
                updated_at: new Date().toISOString(),
            })
            .eq('id', userId)
        if (error) {
            addWarningToState(state, {
                code: 'ENTITLEMENTS_UPDATE_FAILED',
                message: error.message,
            })
        }
    }
    advancePhase(state, 'recreateAnnotationText')
}

async function stepRecreateAnnotationTextPhase(
    deps: WrapperDeps,
    state: MigrationState,
    userId: string,
    pageSize: number,
): Promise<void> {
    let query = deps.db
        .from('content_entities')
        .select('id, metadata')
        .eq('user_id', userId)
        .eq('type', 'annotation')

    const recreateCursor = state.cursors?.recreateAnnotationText
    if (typeof recreateCursor === 'string' && recreateCursor.trim() !== '') {
        query = query.gt('id', recreateCursor)
    }

    const { data: contentItems, error } = await query
        .order('id', { ascending: true })
        .limit(pageSize)

    if (error) {
        throw new Error(
            `Failed to fetch annotations for recreation: ${error.message}`,
        )
    }

    if (!contentItems || contentItems.length === 0) {
        if (state.skipIndexing) {
            completeMigration(state)
        } else {
            advancePhase(state, 'indexing')
        }
        return
    }

    for (const item of contentItems) {
        const metadata = item.metadata as ContentEntity['metadata']
        const annotationContent = metadata.content

        if (!annotationContent) continue

        const { data: sourceLibraryRows, error: sourceLibraryError } =
            await deps.db
                .from('user_content_entities')
                .select('id')
                .eq('user_id', userId)
                .eq('content_id', item.id)
                .limit(1)
        if (sourceLibraryError) {
            console.error(
                `Failed to resolve annotation source library for ${item.id}: ${sourceLibraryError.message}`,
            )
            continue
        }
        const sourceLibraryId = sourceLibraryRows?.[0]?.id
        if (!sourceLibraryId) {
            addWarningToState(state, {
                code: 'ANNOTATION_REFERENCE_SOURCE_MISSING',
                message:
                    'Skipping annotation text recreation due to missing source user_content_entity row.',
                details: { annotationContentId: item.id },
            })
            continue
        }

        const { data: refEntries, error: refError } = await deps.db
            .from('user_content_entity_references')
            .select('target_library_id')
            .eq('source_library_id', sourceLibraryId)

        if (refError) {
            console.error(
                `Failed to fetch references for annotation ${item.id}: ${refError.message}`,
            )
            continue
        }

        const targetLibraryIds =
            refEntries?.map((r) => r.target_library_id) || []
        const inlineReferenceIds =
            extractMemexReferenceContentIdsFromTiptapJSON(annotationContent)
        const resolvedInlineLibraryIdsByLegacy =
            inlineReferenceIds.length > 0
                ? await resolveLibraryIdsForLegacyEntries(
                      deps,
                      userId,
                      inlineReferenceIds.map((legacyId) => ({ legacyId })),
                  )
                : new Map<string, string>()
        const resolvedInlineLibraryIds = inlineReferenceIds
            .map((legacyId) =>
                resolvedInlineLibraryIdsByLegacy.get(
                    legacyLookupKey({ legacyId }),
                ),
            )
            .filter(
                (libraryId): libraryId is string =>
                    typeof libraryId === 'string' && libraryId.trim() !== '',
            )
        const allTargetLibraryIds = [
            ...new Set([...targetLibraryIds, ...resolvedInlineLibraryIds]),
        ]

        const contentEntitiesCache: Record<string, unknown> = {}
        const referenceIds: string[] = []

        if (allTargetLibraryIds.length > 0) {
            for (const idsChunk of chunkValues(
                allTargetLibraryIds,
                IN_QUERY_CHUNK_SIZE,
            )) {
                const { data: targets, error: targetError } = await deps.db
                    .from('user_content_entities')
                    .select(
                        'id, content_id, content_entities!content_id(id, type, metadata)',
                    )
                    .in('id', idsChunk)

                if (targetError) {
                    console.error(
                        `Failed to load annotation reference targets for ${item.id}: ${targetError.message}`,
                    )
                    continue
                }

                if (!targets) continue
                for (const target of targets) {
                    const ce =
                        target.content_entities as unknown as ContentEntity
                    if (ce) {
                        const entityPayload = {
                            id: ce.id,
                            type: ce.type,
                            ...(ce.metadata as ContentEntity['metadata']),
                        }
                        const libraryId = String(target.id)
                        const contentId = String(target.content_id)
                        contentEntitiesCache[libraryId] = entityPayload
                        contentEntitiesCache[contentId] = entityPayload
                        referenceIds.push(libraryId)
                    }
                }
            }
        }

        const compiledText = compileAnnotationWithReferences({
            annotationContent,
            referenceIds,
            contentEntitiesCache,
        })

        if (!state.dryRun) {
            const updatedMetadata = {
                ...metadata,
                text: compiledText,
            }

            const { error: updateError } = await deps.db
                .from('content_entities')
                .update({ metadata: updatedMetadata })
                .eq('id', item.id)
            if (updateError) throw updateError
        }

        state.cursors = {
            ...state.cursors,
            recreateAnnotationText: item.id,
        }
    }

    if (contentItems.length < pageSize) {
        if (state.skipIndexing) {
            completeMigration(state)
        } else {
            advancePhase(state, 'indexing')
        }
    }
}

async function stepIndexingPhase(
    deps: WrapperDeps,
    state: MigrationState,
    userId: string,
    pageSize: number,
): Promise<void> {
    if (state.skipIndexing) {
        completeMigration(state)
        return
    }
    // Delta runs should not reindex the full library. The full pre-migration
    // run is responsible for baseline indexing, while delta focuses on data
    // synchronization and completion.
    if (state.mode === 'delta') {
        completeMigration(state)
        return
    }
    const effectivePageSize = Math.min(pageSize, INDEXING_STEP_LIMIT)
    let query = deps.db
        .from('user_content_entities')
        .select('content_id, content_entities!inner(id, type)')
        .eq('user_id', userId)

    const indexingCursor = state.cursors?.indexing
    if (typeof indexingCursor === 'string' && indexingCursor.trim() !== '') {
        query = query.gt('content_id', indexingCursor)
    }

    const { data: libraryRows, error } = await query
        .order('content_id', { ascending: true })
        .limit(effectivePageSize)

    if (error) {
        throw new Error(
            `Failed to fetch entities for indexing: ${error.message}`,
        )
    }

    const contentItems = (libraryRows ?? [])
        .map((row) => {
            const contentEntity = row.content_entities
            if (!contentEntity || Array.isArray(contentEntity)) {
                return null
            }
            return {
                id: String(contentEntity.id),
                type: String(contentEntity.type),
            }
        })
        .filter((item): item is { id: string; type: string } => item != null)

    if (!contentItems || contentItems.length === 0) {
        completeMigration(state)
        return
    }

    for (const item of contentItems) {
        if (!state.dryRun) {
            try {
                await Promise.race([
                    indexContent(
                        {
                            entity_id: item.id,
                            type: item.type,
                            user_id: userId,
                            force: true,
                            skip_embeddings: Boolean(state.skipEmbeddings),
                        },
                        deps,
                    ),
                    new Promise<never>((_, reject) =>
                        setTimeout(
                            () =>
                                reject(
                                    new Error(
                                        `Indexing timed out after ${INDEXING_ENTITY_TIMEOUT_MS}ms`,
                                    ),
                                ),
                            INDEXING_ENTITY_TIMEOUT_MS,
                        ),
                    ),
                ])
                state.migratedCounts.indexed_entities++
            } catch (err) {
                addWarningToState(state, {
                    code: 'INDEXING_FAILED',
                    message: `Failed to index entity ${item.id}: ${
                        err instanceof Error ? err.message : String(err)
                    }`,
                    details: { entityId: item.id, type: item.type },
                })
            }
        } else {
            state.migratedCounts.indexed_entities++
        }

        state.cursors = {
            ...state.cursors,
            indexing: item.id,
        }
    }

    if (contentItems.length < effectivePageSize) {
        completeMigration(state)
    }
}

async function processMigrationStep(
    deps: WrapperDeps,
    state: MigrationState,
    pageSize: number,
    sourceOverride?: MigrationSourceOverride,
): Promise<MigrationState> {
    if (state.status !== 'running' || state.phase === 'complete') {
        return state
    }
    const firestore = createFirestoreClient(
        state.legacyFirebaseUid,
        sourceOverride,
    )
    const userId = deps.userId as string
    switch (state.phase) {
        case 'profile':
            await stepProfilePhase(deps, firestore, state, userId)
            break
        case 'tags':
            await stepTagsPhase(deps, firestore, state, userId, pageSize)
            break
        case 'folders':
            await stepFoldersPhase(deps, firestore, state, userId, pageSize)
            break
        case 'assets': {
            const storage = createStorageClient(
                state.legacyFirebaseUid,
                sourceOverride,
            )
            await stepAssetsPhase(deps, storage, state, userId, pageSize)
            break
        }
        case 'content':
            await stepContentPhase(deps, firestore, state, userId, pageSize)
            break
        case 'threads':
            await stepThreadsPhase(deps, firestore, state, userId, pageSize)
            break
        case 'prompts':
            await stepPromptsPhase(deps, firestore, state, userId, pageSize)
            break
        case 'relations':
            await stepRelationsPhase(deps, firestore, state, userId, pageSize)
            break
        case 'entitlements':
            await stepEntitlementsPhase(deps, firestore, state, userId)
            break
        case 'recreateAnnotationText':
            await stepRecreateAnnotationTextPhase(deps, state, userId, pageSize)
            break
        case 'indexing':
            await stepIndexingPhase(deps, state, userId, pageSize)
            break
    }
    state.updatedAt = new Date().toISOString()
    return state
}

async function resolveLegacyFirebaseUid(
    deps: WrapperDeps,
    userId: string,
    inputLegacyFirebaseUid?: string,
): Promise<string | null> {
    const fromInput = inputLegacyFirebaseUid?.trim()
    if (fromInput) {
        return fromInput
    }
    const { settings } = await readProfileSettings(deps, userId)
    const fromSettings = settings.legacyFirebaseUid
    if (typeof fromSettings === 'string' && fromSettings.trim()) {
        return fromSettings.trim()
    }
    return null
}

async function resolveDeltaSince(
    deps: WrapperDeps,
    userId: string,
    inputSince?: string,
): Promise<string> {
    const fromInput = inputSince?.trim()
    if (fromInput) {
        return parseIsoBoundary(fromInput, 'since')
    }

    const { data, error } = await deps.db
        .from('user_data_migration_state')
        .select('full_cutoff_at')
        .eq('user_id', userId)
        .maybeSingle()
    if (error) {
        throw new Error(
            `Failed to resolve delta since from user_data_migration_state: ${error.message}`,
        )
    }

    const fromState = data?.full_cutoff_at
    if (!fromState) {
        console.warn(
            `[migrate-user-data] missing user_data_migration_state.full_cutoff_at for user ${userId}; defaulting delta since=${DELTA_SINCE_FALLBACK_ISO}`,
        )
        return DELTA_SINCE_FALLBACK_ISO
    }
    return parseIsoBoundary(String(fromState), 'since')
}

async function persistMigrationRunStarted(
    deps: WrapperDeps,
    input: {
        userId: string
        legacyFirebaseUid: string
        mode: 'full' | 'delta'
        startedAt: string
        cutoffAt: string
        since?: string
    },
): Promise<void> {
    const payload: Record<string, unknown> = {
        user_id: input.userId,
        legacy_firebase_uid: input.legacyFirebaseUid,
        updated_at: input.startedAt,
        last_error: null,
    }

    if (input.mode === 'full') {
        Object.assign(payload, {
            full_cutoff_at: input.cutoffAt,
            full_status: 'running',
            full_started_at: input.startedAt,
            full_completed_at: null,
            // A fresh full migration should not implicitly mark delta as completed.
            // Leave delta in a pending state so it can be triggered explicitly later.
            delta_status: 'pending',
            delta_started_at: null,
            delta_completed_at: null,
        })
    } else {
        Object.assign(payload, {
            // Keep canonical anchor stable during a delta run; it advances on completion.
            full_cutoff_at: input.since ?? DELTA_SINCE_FALLBACK_ISO,
            delta_status: 'running',
            delta_started_at: input.startedAt,
            delta_completed_at: null,
        })
    }

    const { error } = await deps.db
        .from('user_data_migration_state')
        .upsert(payload, { onConflict: 'user_id' })

    if (error) {
        throw new Error(
            `Failed to persist migration start state in user_data_migration_state: ${error.message}`,
        )
    }
}

async function persistMigrationRunCompleted(
    deps: WrapperDeps,
    input: {
        userId: string
        legacyFirebaseUid: string
        mode: 'full' | 'delta'
        completedAt: string
        cutoffAt?: string
    },
): Promise<void> {
    if (!input.cutoffAt) {
        console.warn(
            `[migrate-user-data] completed ${input.mode} run without cutoffAt for user ${input.userId}; canonical since anchor not advanced.`,
        )
        return
    }

    const payload: Record<string, unknown> = {
        user_id: input.userId,
        legacy_firebase_uid: input.legacyFirebaseUid,
        full_cutoff_at: input.cutoffAt,
        updated_at: input.completedAt,
        last_error: null,
    }

    if (input.mode === 'full') {
        Object.assign(payload, {
            full_status: 'completed',
            full_completed_at: input.completedAt,
        })
    } else {
        Object.assign(payload, {
            delta_status: 'completed',
            delta_completed_at: input.completedAt,
        })
    }

    const { error } = await deps.db
        .from('user_data_migration_state')
        .upsert(payload, { onConflict: 'user_id' })

    if (error) {
        throw new Error(
            `Failed to persist migration completion state in user_data_migration_state: ${error.message}`,
        )
    }
}

async function migrateUserDataFn(
    input: MigrateInput,
    deps: WrapperDeps,
): Promise<MigrationProgressResponse> {
    const userId = deps.userId
    if (!userId) {
        throw new Error('Authentication required')
    }

    const action = input.action ?? 'status'
    if (action !== 'status' && !isMigrationWorkerRequest(deps.request)) {
        throw new Error(
            'Migration mutations are restricted to the migration worker',
        )
    }
    const mode: 'full' | 'delta' = input.mode === 'delta' ? 'delta' : 'full'
    const dryRun = Boolean(input.dryRun)
    const hasSkipIndexingInput = typeof input.skipIndexing === 'boolean'
    const skipIndexing = input.skipIndexing === true
    const hasSkipEmbeddingsInput = typeof input.skipEmbeddings === 'boolean'
    const skipEmbeddings = hasSkipEmbeddingsInput
        ? input.skipEmbeddings === true
        : mode === 'delta'
    const cutoffAt = parseIsoBoundary(input.cutoffAt, 'cutoffAt')
    const requestedSince = parseIsoBoundary(input.since, 'since')
    const targetContentEntityId = input.targetContentEntityId?.trim()
    if (
        requestedSince &&
        cutoffAt &&
        Date.parse(requestedSince) > Date.parse(cutoffAt)
    ) {
        throw new Error('"since" cannot be after "cutoffAt".')
    }
    const sourceOverride = input.sourceOverride

    if (action === 'status') {
        const { state, execution } = await readMigrationSnapshot(deps, userId)
        if (!state) {
            const legacyFirebaseUid = await resolveLegacyFirebaseUid(
                deps,
                userId,
                input.legacyFirebaseUid,
            )
            if (!legacyFirebaseUid) {
                const effectiveSince =
                    mode === 'delta'
                        ? await resolveDeltaSince(deps, userId, requestedSince)
                        : requestedSince
                if (mode === 'delta' && !effectiveSince) {
                    throw new Error('Delta mode requires "since" timestamp.')
                }
                if (
                    effectiveSince &&
                    cutoffAt &&
                    Date.parse(effectiveSince) > Date.parse(cutoffAt)
                ) {
                    throw new Error('"since" cannot be after "cutoffAt".')
                }
                return toProgressResponse(
                    'status',
                    userId,
                    createNotStartedState({
                        // Keep legacyFirebaseUid optional for status probing when migration identity is unknown.
                        // This value is never used to execute migration without an explicit start.
                        legacyFirebaseUid: userId,
                        source: input.source ?? 'firebase-production',
                        dryRun,
                        skipIndexing,
                        skipEmbeddings,
                        mode,
                        cutoffAt,
                        since: effectiveSince,
                        targetContentEntityId,
                    }),
                    execution,
                )
            }
            const effectiveSince =
                mode === 'delta'
                    ? await resolveDeltaSince(deps, userId, requestedSince)
                    : requestedSince
            if (mode === 'delta' && !effectiveSince) {
                throw new Error('Delta mode requires "since" timestamp.')
            }
            if (
                effectiveSince &&
                cutoffAt &&
                Date.parse(effectiveSince) > Date.parse(cutoffAt)
            ) {
                throw new Error('"since" cannot be after "cutoffAt".')
            }
            return toProgressResponse(
                'status',
                userId,
                createNotStartedState({
                    legacyFirebaseUid,
                    source: input.source ?? 'firebase-production',
                    dryRun,
                    skipIndexing,
                    skipEmbeddings,
                    mode,
                    cutoffAt,
                    since: effectiveSince,
                    targetContentEntityId,
                }),
                execution,
            )
        }
        return toProgressResponse('status', userId, state, execution)
    }

    if (action === 'start') {
        await assertUserProfileExists(deps, userId)
        const source = resolveMigrationSourceKind(input)
        if (sourceOverride) {
            assertSourceOverrideAllowed(deps.request)
        }
        const { state: existing, execution } = await readMigrationSnapshot(
            deps,
            userId,
        )
        const legacyFirebaseUid = await resolveLegacyFirebaseUid(
            deps,
            userId,
            input.legacyFirebaseUid ?? existing?.legacyFirebaseUid,
        )
        if (!legacyFirebaseUid) {
            throw new Error(
                'Missing legacyFirebaseUid. Provide it in request or set user_profiles.settings.legacyFirebaseUid.',
            )
        }
        if (
            input.reuseCompleted === true &&
            cutoffAt &&
            existing?.status === 'complete' &&
            existing.legacyFirebaseUid === legacyFirebaseUid &&
            (existing.source ?? 'firebase-production') === source &&
            existing.mode === mode &&
            existing.cutoffAt === cutoffAt &&
            existing.since === requestedSince &&
            existing.dryRun === dryRun &&
            Boolean(existing.skipIndexing) === skipIndexing &&
            Boolean(existing.skipEmbeddings) === skipEmbeddings &&
            existing.targetContentEntityId === targetContentEntityId
        ) {
            return toProgressResponse('start', userId, existing, execution)
        }
        if (
            existing &&
            (existing.status === 'running' || existing.status === 'failed') &&
            existing.legacyFirebaseUid === legacyFirebaseUid
        ) {
            if (input.mode && existing.mode !== mode) {
                throw new Error(
                    `Migration already running in mode "${existing.mode}".`,
                )
            }
            if ((existing.source ?? 'firebase-production') !== source) {
                throw new Error(
                    `Migration already running with source "${existing.source ?? 'firebase-production'}".`,
                )
            }
            if (cutoffAt && existing.cutoffAt !== cutoffAt) {
                throw new Error(
                    'Migration already running with a different cutoffAt.',
                )
            }
            if (requestedSince && existing.since !== requestedSince) {
                throw new Error(
                    'Migration already running with a different since.',
                )
            }
            if (
                hasSkipIndexingInput &&
                Boolean(existing.skipIndexing) !== skipIndexing
            ) {
                throw new Error(
                    'Migration already running with different skipIndexing.',
                )
            }
            if (
                hasSkipEmbeddingsInput &&
                Boolean(existing.skipEmbeddings) !== skipEmbeddings
            ) {
                throw new Error(
                    'Migration already running with different skipEmbeddings.',
                )
            }
            if (
                targetContentEntityId &&
                existing.targetContentEntityId !== targetContentEntityId
            ) {
                throw new Error(
                    'Migration already running with a different targetContentEntityId.',
                )
            }
            if (existing.status === 'failed') {
                existing.status = 'running'
                delete existing.error
                existing.updatedAt = new Date().toISOString()
                const idleExecution = createIdleExecutionState()
                await saveMigrationSnapshot(deps, userId, {
                    state: existing,
                    execution: idleExecution,
                })
                return toProgressResponse(
                    'start',
                    userId,
                    existing,
                    idleExecution,
                )
            }
            return toProgressResponse('start', userId, existing, execution)
        }

        const effectiveSince =
            mode === 'delta'
                ? await resolveDeltaSince(deps, userId, requestedSince)
                : requestedSince
        const effectiveCutoffAt = cutoffAt ?? new Date().toISOString()
        if (mode === 'delta' && !effectiveSince) {
            throw new Error('Delta mode requires "since" timestamp.')
        }
        if (
            effectiveSince &&
            effectiveCutoffAt &&
            Date.parse(effectiveSince) > Date.parse(effectiveCutoffAt)
        ) {
            throw new Error('"since" cannot be after "cutoffAt".')
        }

        const state = createInitialState({
            legacyFirebaseUid,
            source,
            dryRun,
            skipIndexing,
            skipEmbeddings,
            mode,
            cutoffAt: effectiveCutoffAt,
            since: effectiveSince,
            targetContentEntityId,
        })
        await persistMigrationRunStarted(deps, {
            userId,
            legacyFirebaseUid,
            mode,
            startedAt: state.startedAt,
            cutoffAt: effectiveCutoffAt,
            since: effectiveSince,
        })
        await saveMigrationSnapshot(deps, userId, {
            state,
            execution: createIdleExecutionState(),
        })
        return toProgressResponse(
            'start',
            userId,
            state,
            createIdleExecutionState(),
        )
    }

    if (action === 'process') {
        await assertUserProfileExists(deps, userId)
        const source = resolveMigrationSourceKind(input)
        if (sourceOverride) {
            assertSourceOverrideAllowed(deps.request)
        }
        const { profile, state, execution } = await readMigrationSnapshot(
            deps,
            userId,
        )
        if (!state) {
            throw new Error(
                'Migration has not been started. Call action="start" first.',
            )
        }
        if (!profile.updatedAt) {
            throw new Error('Migration profile is missing its update timestamp')
        }
        const requestedLegacyFirebaseUid = input.legacyFirebaseUid?.trim()
        if (
            requestedLegacyFirebaseUid &&
            state.legacyFirebaseUid !== requestedLegacyFirebaseUid
        ) {
            throw new Error(
                `Current migration is for ${state.legacyFirebaseUid}; requested ${requestedLegacyFirebaseUid}.`,
            )
        }
        if (input.mode && state.mode !== mode) {
            throw new Error(
                `Current migration mode is "${state.mode}". Requested "${mode}".`,
            )
        }
        if ((state.source ?? 'firebase-production') !== source) {
            throw new Error(
                `Current migration source is "${state.source ?? 'firebase-production'}". Requested "${source}".`,
            )
        }
        if (cutoffAt && state.cutoffAt !== cutoffAt) {
            throw new Error(
                'Current migration cutoffAt does not match request.',
            )
        }
        if (requestedSince && state.since !== requestedSince) {
            throw new Error('Current migration since does not match request.')
        }
        if (
            hasSkipIndexingInput &&
            Boolean(state.skipIndexing) !== skipIndexing
        ) {
            throw new Error(
                'Current migration skipIndexing does not match request.',
            )
        }
        if (
            hasSkipEmbeddingsInput &&
            Boolean(state.skipEmbeddings) !== skipEmbeddings
        ) {
            throw new Error(
                'Current migration skipEmbeddings does not match request.',
            )
        }
        if (
            targetContentEntityId &&
            state.targetContentEntityId !== targetContentEntityId
        ) {
            throw new Error(
                'Current migration targetContentEntityId does not match request.',
            )
        }
        if (isExecutionLocked(execution)) {
            return toProgressResponse('process', userId, state, execution)
        }

        const runningExecution = createRunningExecutionState()
        const acquired = await saveMigrationSnapshot(deps, userId, {
            execution: runningExecution,
            expectedProfile: {
                settings: profile.settings,
                updatedAt: profile.updatedAt,
            },
        })
        if (!acquired) {
            const latest = await readMigrationSnapshot(deps, userId)
            if (!latest.state) throw new Error('Migration state was removed')
            return toProgressResponse(
                'process',
                userId,
                latest.state,
                latest.execution,
            )
        }

        const pageSize = getChunkSize(input)
        try {
            const nextState = await processMigrationStep(
                deps,
                state,
                pageSize,
                sourceOverride,
            )
            if (
                nextState.status === 'complete' ||
                nextState.phase === 'complete'
            ) {
                await persistMigrationRunCompleted(deps, {
                    userId,
                    legacyFirebaseUid: nextState.legacyFirebaseUid,
                    mode: nextState.mode,
                    completedAt:
                        nextState.completedAt ?? new Date().toISOString(),
                    cutoffAt: nextState.cutoffAt,
                })
            }
            const idleExecution = withExecutionFinished(runningExecution)
            await saveMigrationSnapshot(deps, userId, {
                state: nextState,
                execution: idleExecution,
            })
            return toProgressResponse(
                'process',
                userId,
                nextState,
                idleExecution,
            )
        } catch (error) {
            state.status = 'failed'
            state.error = serializeErrorForState(error)
            state.updatedAt = new Date().toISOString()
            await saveMigrationSnapshot(deps, userId, {
                state,
                execution: withExecutionFinished(runningExecution),
            })
            throw error
        }
    }

    throw new Error(`Unsupported action "${action}". Use start/status/process.`)
}

const handler = createFunctionHandler(
    {
        requiresAuth: true,
        requireServerVerifiedAuth: true,
        oauthExposure: false,
        serviceAuth: {
            envVar: 'MEMEX_SERVICE_ROLE_KEY',
            headerName: MIGRATION_WORKER_HEADER,
            userIdHeader: MIGRATION_WORKER_USER_HEADER,
        },
    },
    migrateUserDataFn,
)

Deno.serve(handler)
