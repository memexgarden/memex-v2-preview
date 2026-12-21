/// <reference lib="deno.ns" />

import type {
    FirestoreDoc,
    FirestoreUserData,
    MigrationSourceOverride,
    ServiceAccount,
    SourceOverrideDoc,
} from './types.ts'

export type FirestoreClientLike = {
    getDocument(path: string): Promise<FirestoreDoc | null>
    listCollectionDocs(path: string): Promise<FirestoreDoc[]>
    listCollectionDocsPage(
        path: string,
        options?: { pageSize?: number; pageToken?: string | null },
    ): Promise<{ docs: FirestoreDoc[]; nextPageToken: string | null }>
    listCollectionDocsPageByTimeWindow(
        path: string,
        options: {
            pageSize?: number
            pageToken?: string | null
            sinceMs?: number | null
            cutoffMs?: number | null
            timestampField?: 'updatedAt' | 'createdAt'
        },
    ): Promise<{ docs: FirestoreDoc[]; nextPageToken: string | null }>
    listCollectionIds(documentPath: string): Promise<string[]>
}

export type StorageObject = {
    name: string
    size: string
    updated: string
    contentType?: string
}

export type StorageClientLike = {
    listObjects(
        prefix: string,
        options?: { pageSize?: number; pageToken?: string | null },
    ): Promise<{ objects: StorageObject[]; nextPageToken: string | null }>
    downloadObject(name: string): Promise<Uint8Array>
}

const YOUTUBE_SHARED_TRANSCRIPT_COLLECTION_NAMES = [
    'youtubeTranscriptsAndSummaries',
    'YouTubetranscriptsandsummaries',
]

function decodeFirestoreValue(
    value: Record<string, unknown> | undefined,
): unknown {
    if (!value) return null
    if ('nullValue' in value) return null
    if ('booleanValue' in value) return Boolean(value.booleanValue)
    if ('integerValue' in value) {
        const numeric = Number(value.integerValue)
        return Number.isSafeInteger(numeric) ? numeric : value.integerValue
    }
    if ('doubleValue' in value) return Number(value.doubleValue)
    if ('timestampValue' in value) return value.timestampValue
    if ('stringValue' in value) return value.stringValue
    if ('bytesValue' in value) return value.bytesValue
    if ('referenceValue' in value) return value.referenceValue
    if ('geoPointValue' in value) {
        const gp = value.geoPointValue as Record<string, number>
        return { latitude: gp.latitude, longitude: gp.longitude }
    }
    if ('arrayValue' in value) {
        const arr =
            (value.arrayValue as { values?: Array<Record<string, unknown>> })
                .values ?? []
        return arr.map((item) => decodeFirestoreValue(item))
    }
    if ('mapValue' in value) {
        const fields =
            (
                value.mapValue as {
                    fields?: Record<string, Record<string, unknown>>
                }
            ).fields ?? {}
        const decoded: Record<string, unknown> = {}
        for (const [key, child] of Object.entries(fields)) {
            decoded[key] = decodeFirestoreValue(child)
        }
        return decoded
    }
    return value
}

function decodeFirestoreFields(
    fields: Record<string, Record<string, unknown>>,
): Record<string, unknown> {
    const decoded: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(fields ?? {})) {
        decoded[key] = decodeFirestoreValue(value)
    }
    return decoded
}

function extractDocumentPath(fullName: string, projectId: string): string {
    const prefix = `projects/${projectId}/databases/(default)/documents/`
    return fullName.startsWith(prefix)
        ? fullName.slice(prefix.length)
        : fullName
}

function extractDocumentId(path: string): string {
    const segments = path.split('/')
    return segments[segments.length - 1]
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

type RunQueryCursorValue =
    | { timestampValue: string }
    | { integerValue: string }
    | { doubleValue: number }

type RunQueryCursor = {
    value: RunQueryCursorValue
    docPath: string
}

function parseRunQueryCursorValue(value: unknown): RunQueryCursorValue | null {
    if (typeof value !== 'object' || value === null) {
        return null
    }
    if (
        'timestampValue' in value &&
        typeof value.timestampValue === 'string' &&
        value.timestampValue
    ) {
        return { timestampValue: value.timestampValue }
    }
    if (
        'integerValue' in value &&
        typeof value.integerValue === 'string' &&
        value.integerValue
    ) {
        return { integerValue: value.integerValue }
    }
    if (
        'doubleValue' in value &&
        typeof value.doubleValue === 'number' &&
        Number.isFinite(value.doubleValue)
    ) {
        return { doubleValue: value.doubleValue }
    }
    return null
}

function encodeRunQueryCursor(input: RunQueryCursor): string {
    return btoa(JSON.stringify({ v: 3, ...input }))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '')
}

function decodeRunQueryCursor(
    token: string | null | undefined,
    timestampField: 'updatedAt' | 'createdAt',
): RunQueryCursor | { tsMs: number; docPath: string } | null {
    if (!token || token.trim() === '') {
        return null
    }
    try {
        const normalized = token.replaceAll('-', '+').replaceAll('_', '/')
        const padding = '='.repeat((4 - (normalized.length % 4 || 4)) % 4)
        const parsed = JSON.parse(atob(normalized + padding)) as {
            v?: number
            tsMs?: unknown
            value?: unknown
            docPath?: unknown
        }
        if (
            typeof parsed.docPath !== 'string' ||
            parsed.docPath.trim() === ''
        ) {
            return null
        }
        if (parsed.v === 3) {
            const value = parseRunQueryCursorValue(parsed.value)
            return value ? { value, docPath: parsed.docPath } : null
        }
        if (
            parsed.v === 2 &&
            typeof parsed.value === 'string' &&
            parsed.value
        ) {
            return {
                value:
                    timestampField === 'updatedAt'
                        ? { timestampValue: parsed.value }
                        : { integerValue: parsed.value },
                docPath: parsed.docPath,
            }
        }
        const tsMs = toEpochMs(parsed.tsMs)
        return parsed.v === 1 && tsMs != null
            ? { tsMs, docPath: parsed.docPath }
            : null
    } catch {
        return null
    }
}

function toFirestoreBoundaryValue(
    timestampField: 'updatedAt' | 'createdAt',
    epochMs: number,
): Record<string, string> {
    if (timestampField === 'updatedAt') {
        return { timestampValue: new Date(Math.floor(epochMs)).toISOString() }
    }
    return { integerValue: String(Math.floor(epochMs)) }
}

function base64UrlEncode(input: Uint8Array | string): string {
    const bytes =
        typeof input === 'string' ? new TextEncoder().encode(input) : input
    let binary = ''
    for (const byte of bytes) {
        binary += String.fromCharCode(byte)
    }
    return btoa(binary)
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '')
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
    const base64 = pem
        .replace('-----BEGIN PRIVATE KEY-----', '')
        .replace('-----END PRIVATE KEY-----', '')
        .replaceAll(/\s+/g, '')
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i)
    }
    return bytes.buffer
}

function isTransientStatus(status: number): boolean {
    return status === 429 || (status >= 500 && status < 600)
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

function backoffDelayMs(attempt: number): number {
    const base = 300 * 2 ** (attempt - 1)
    const jitter = Math.floor(Math.random() * 200)
    return Math.min(base + jitter, 5_000)
}

const scope =
    'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/devstorage.read_only'

async function createGoogleAccessToken(sa: ServiceAccount): Promise<string> {
    const nowSeconds = Math.floor(Date.now() / 1000)

    const header = {
        alg: 'RS256',
        typ: 'JWT',
    }
    const payload = {
        iss: sa.clientEmail,
        scope,
        aud: 'https://oauth2.googleapis.com/token',
        iat: nowSeconds,
        exp: nowSeconds + 3600,
    }

    const unsignedToken = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(
        JSON.stringify(payload),
    )}`

    const key = await crypto.subtle.importKey(
        'pkcs8',
        pemToArrayBuffer(sa.privateKey),
        {
            name: 'RSASSA-PKCS1-v1_5',
            hash: 'SHA-256',
        },
        false,
        ['sign'],
    )

    const signature = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        key,
        new TextEncoder().encode(unsignedToken),
    )

    const assertion = `${unsignedToken}.${base64UrlEncode(
        new Uint8Array(signature),
    )}`

    let lastError = 'unknown'
    for (let attempt = 1; attempt <= 5; attempt += 1) {
        const response = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({
                grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                assertion,
            }),
        })

        if (response.ok) {
            const json = (await response.json()) as { access_token?: string }
            if (!json.access_token) {
                throw new Error('Google token response missing access_token')
            }
            return json.access_token
        }

        const text = await response.text()
        lastError = `HTTP ${response.status}: ${text}`
        if (!isTransientStatus(response.status) || attempt === 5) {
            break
        }
        await sleep(backoffDelayMs(attempt))
    }

    throw new Error(`Failed to exchange Google access token: ${lastError}`)
}

export function getServiceAccountFromEnv(): ServiceAccount {
    const inline = Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON')
    if (inline) {
        const parsed = JSON.parse(inline) as {
            project_id?: string
            client_email?: string
            private_key?: string
        }
        if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
            throw new Error(
                'FIREBASE_SERVICE_ACCOUNT_JSON is missing project_id/client_email/private_key',
            )
        }
        return {
            projectId: parsed.project_id,
            clientEmail: parsed.client_email,
            privateKey: parsed.private_key,
        }
    }

    const projectId =
        Deno.env.get('FIREBASE_PROJECT_ID') ??
        Deno.env.get('GCP_PROJECT_ID') ??
        ''
    const clientEmail =
        Deno.env.get('FIREBASE_CLIENT_EMAIL') ??
        Deno.env.get('GCP_CLIENT_EMAIL') ??
        ''
    const privateKeyRaw =
        Deno.env.get('FIREBASE_PRIVATE_KEY') ??
        Deno.env.get('GCP_PRIVATE_KEY') ??
        ''

    if (!projectId || !clientEmail || !privateKeyRaw) {
        throw new Error(
            'Missing Firestore credentials. Set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_PROJECT_ID/FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY',
        )
    }

    return {
        projectId,
        clientEmail,
        privateKey: privateKeyRaw.replaceAll('\\n', '\n'),
    }
}

export class FirestoreRestClient implements FirestoreClientLike {
    private readonly baseUrl: string
    private accessToken: string | null = null
    private tokenCreatedAt = 0

    constructor(private readonly sa: ServiceAccount) {
        this.baseUrl = `https://firestore.googleapis.com/v1/projects/${sa.projectId}/databases/(default)`
    }

    private async getAccessToken(): Promise<string> {
        const now = Date.now()
        if (this.accessToken && now - this.tokenCreatedAt < 50 * 60 * 1000) {
            return this.accessToken
        }
        this.accessToken = await createGoogleAccessToken(this.sa)
        this.tokenCreatedAt = now
        return this.accessToken
    }

    private async requestJson<T>(
        path: string,
        init?: RequestInit & { bodyJson?: unknown },
    ): Promise<T> {
        const token = await this.getAccessToken()
        const headers = new Headers(init?.headers)
        headers.set('Authorization', `Bearer ${token}`)
        if (init?.bodyJson !== undefined) {
            headers.set('Content-Type', 'application/json')
        }

        const url = `${this.baseUrl}${path}`
        let lastError = 'unknown'

        for (let attempt = 1; attempt <= 4; attempt += 1) {
            const response = await fetch(url, {
                ...init,
                headers,
                body:
                    init?.bodyJson !== undefined
                        ? JSON.stringify(init.bodyJson)
                        : init?.body,
            })

            if (response.status === 404) {
                throw new Error('NOT_FOUND')
            }

            if (response.ok) {
                return (await response.json()) as T
            }

            const text = await response.text()
            lastError = `Firestore API error (${response.status}): ${text}`
            if (!isTransientStatus(response.status) || attempt === 4) {
                break
            }
            await sleep(backoffDelayMs(attempt))
        }

        throw new Error(lastError)
    }

    async getDocument(path: string): Promise<FirestoreDoc | null> {
        try {
            const encodedPath = encodeURI(path)
            const json = await this.requestJson<{
                name: string
                fields?: Record<string, Record<string, unknown>>
                createTime?: string
                updateTime?: string
            }>(`/documents/${encodedPath}`, { method: 'GET' })

            return {
                id: extractDocumentId(path),
                path,
                data: decodeFirestoreFields(json.fields ?? {}),
                createTime: json.createTime,
                updateTime: json.updateTime,
            }
        } catch (error) {
            if (error instanceof Error && error.message === 'NOT_FOUND') {
                return null
            }
            throw error
        }
    }

    async listCollectionDocsPage(
        collectionPath: string,
        options?: {
            pageSize?: number
            pageToken?: string | null
        },
    ): Promise<{ docs: FirestoreDoc[]; nextPageToken: string | null }> {
        const pageSize = Math.max(1, Math.min(options?.pageSize ?? 100, 500))
        const search = new URLSearchParams({ pageSize: String(pageSize) })
        if (options?.pageToken) {
            search.set('pageToken', options.pageToken)
        }
        const encodedPath = encodeURI(collectionPath)
        try {
            const json = await this.requestJson<{
                documents?: Array<{
                    name: string
                    fields?: Record<string, Record<string, unknown>>
                    createTime?: string
                    updateTime?: string
                }>
                nextPageToken?: string
            }>(`/documents/${encodedPath}?${search.toString()}`, {
                method: 'GET',
            })

            const docs = (json.documents ?? []).map((doc) => {
                const path = extractDocumentPath(doc.name, this.sa.projectId)
                return {
                    id: extractDocumentId(path),
                    path,
                    data: decodeFirestoreFields(doc.fields ?? {}),
                    createTime: doc.createTime,
                    updateTime: doc.updateTime,
                }
            })
            return {
                docs,
                nextPageToken: json.nextPageToken ?? null,
            }
        } catch (error) {
            if (error instanceof Error && error.message === 'NOT_FOUND') {
                return { docs: [], nextPageToken: null }
            }
            throw error
        }
    }

    async listCollectionDocsPageByTimeWindow(
        collectionPath: string,
        options: {
            pageSize?: number
            pageToken?: string | null
            sinceMs?: number | null
            cutoffMs?: number | null
            timestampField?: 'updatedAt' | 'createdAt'
        },
    ): Promise<{ docs: FirestoreDoc[]; nextPageToken: string | null }> {
        const pageSize = Math.max(1, Math.min(options.pageSize ?? 100, 500))
        const timestampField = options.timestampField ?? 'updatedAt'
        const sinceMs = toEpochMs(options.sinceMs)
        const cutoffMs = toEpochMs(options.cutoffMs)
        if (sinceMs == null && cutoffMs == null) {
            return this.listCollectionDocsPage(collectionPath, {
                pageSize,
                pageToken: options.pageToken,
            })
        }

        const segments = collectionPath.split('/').filter(Boolean)
        if (segments.length < 2) {
            return this.listCollectionDocsPage(collectionPath, {
                pageSize,
                pageToken: options.pageToken,
            })
        }
        const collectionId = segments[segments.length - 1]
        const parentPath = segments.slice(0, -1).join('/')

        const filters: Array<Record<string, unknown>> = []
        if (sinceMs != null) {
            filters.push({
                fieldFilter: {
                    field: { fieldPath: timestampField },
                    op: 'GREATER_THAN',
                    value: toFirestoreBoundaryValue(timestampField, sinceMs),
                },
            })
        }
        if (cutoffMs != null) {
            filters.push({
                fieldFilter: {
                    field: { fieldPath: timestampField },
                    op: 'LESS_THAN_OR_EQUAL',
                    value: toFirestoreBoundaryValue(timestampField, cutoffMs),
                },
            })
        }

        const cursor = decodeRunQueryCursor(options.pageToken, timestampField)
        const query: Record<string, unknown> = {
            from: [{ collectionId }],
            limit: pageSize,
            orderBy: [
                {
                    field: { fieldPath: timestampField },
                    direction: 'ASCENDING',
                },
                {
                    field: { fieldPath: '__name__' },
                    direction: 'ASCENDING',
                },
            ],
        }
        if (filters.length === 1) {
            query.where = filters[0]
        }
        if (filters.length > 1) {
            query.where = {
                compositeFilter: {
                    op: 'AND',
                    filters,
                },
            }
        }
        if (cursor) {
            query.startAt = {
                before: false,
                values: [
                    'value' in cursor
                        ? cursor.value
                        : toFirestoreBoundaryValue(timestampField, cursor.tsMs),
                    {
                        referenceValue: `projects/${this.sa.projectId}/databases/(default)/documents/${cursor.docPath}`,
                    },
                ],
            }
        }

        const encodedParent = encodeURI(parentPath)
        const runQueryPath = encodedParent
            ? `/documents/${encodedParent}:runQuery`
            : '/documents:runQuery'
        const rows = await this.requestJson<
            Array<{
                document?: {
                    name: string
                    fields?: Record<string, Record<string, unknown>>
                    createTime?: string
                    updateTime?: string
                }
            }>
        >(runQueryPath, {
            method: 'POST',
            bodyJson: {
                structuredQuery: query,
            },
        })

        const docs: FirestoreDoc[] = []
        let lastCursorValue: Record<string, unknown> | undefined
        for (const row of rows ?? []) {
            if (!row.document?.name) {
                continue
            }
            const path = extractDocumentPath(
                row.document.name,
                this.sa.projectId,
            )
            docs.push({
                id: extractDocumentId(path),
                path,
                data: decodeFirestoreFields(row.document.fields ?? {}),
                createTime: row.document.createTime,
                updateTime: row.document.updateTime,
            })
            lastCursorValue = row.document.fields?.[timestampField]
        }

        let nextPageToken: string | null = null
        if (docs.length === pageSize) {
            const lastDoc = docs[docs.length - 1]
            const value = parseRunQueryCursorValue(lastCursorValue)
            if (!value) {
                throw new Error(
                    `Firestore query returned an invalid ${timestampField} cursor`,
                )
            }
            nextPageToken = encodeRunQueryCursor({
                value,
                docPath: lastDoc.path,
            })
        }

        return {
            docs,
            nextPageToken,
        }
    }

    async listCollectionDocs(collectionPath: string): Promise<FirestoreDoc[]> {
        const results: FirestoreDoc[] = []
        let pageToken: string | null = null
        while (true) {
            const page = await this.listCollectionDocsPage(collectionPath, {
                pageSize: 500,
                pageToken,
            })
            results.push(...page.docs)
            if (!page.nextPageToken) {
                break
            }
            pageToken = page.nextPageToken
        }
        return results
    }

    async listCollectionIds(documentPath: string): Promise<string[]> {
        try {
            const json = await this.requestJson<{ collectionIds?: string[] }>(
                `/documents/${encodeURI(documentPath)}:listCollectionIds`,
                {
                    method: 'POST',
                    bodyJson: { pageSize: 200 },
                },
            )
            return json.collectionIds ?? []
        } catch (error) {
            if (error instanceof Error && error.message === 'NOT_FOUND') {
                return []
            }
            throw error
        }
    }
}

export class StorageRestClient implements StorageClientLike {
    private readonly baseUrl: string
    private accessToken: string | null = null
    private tokenCreatedAt = 0
    private readonly bucket: string

    constructor(
        private readonly sa: ServiceAccount,
        bucket?: string,
    ) {
        this.bucket =
            bucket ??
            Deno.env.get('FIREBASE_STORAGE_BUCKET') ??
            `${sa.projectId}.appspot.com`
        this.baseUrl = `https://storage.googleapis.com/storage/v1/b/${this.bucket}/o`
    }

    private async getAccessToken(): Promise<string> {
        const now = Date.now()
        if (this.accessToken && now - this.tokenCreatedAt < 50 * 60 * 1000) {
            return this.accessToken
        }
        this.accessToken = await createGoogleAccessToken(this.sa)
        this.tokenCreatedAt = now
        return this.accessToken
    }

    async listObjects(
        prefix: string,
        options?: { pageSize?: number; pageToken?: string | null },
    ): Promise<{ objects: StorageObject[]; nextPageToken: string | null }> {
        const token = await this.getAccessToken()
        const search = new URLSearchParams({
            prefix,
            maxResults: String(options?.pageSize ?? 100),
        })
        if (options?.pageToken) {
            search.set('pageToken', options.pageToken)
        }

        const response = await fetch(`${this.baseUrl}?${search.toString()}`, {
            headers: { Authorization: `Bearer ${token}` },
        })

        if (!response.ok) {
            const text = await response.text()
            throw new Error(`Storage API error (${response.status}): ${text}`)
        }

        const json = (await response.json()) as {
            items?: Array<{
                name: string
                size: string
                updated: string
                contentType?: string
            }>
            nextPageToken?: string
        }
        return {
            objects: (json.items ?? []).map((item) => ({
                name: item.name,
                size: item.size,
                updated: item.updated,
                contentType: item.contentType,
            })),
            nextPageToken: json.nextPageToken ?? null,
        }
    }

    async downloadObject(name: string): Promise<Uint8Array> {
        const token = await this.getAccessToken()
        const encodedName = encodeURIComponent(name)
        const response = await fetch(
            `${this.baseUrl}/${encodedName}?alt=media`,
            {
                headers: { Authorization: `Bearer ${token}` },
            },
        )

        if (!response.ok) {
            const text = await response.text()
            throw new Error(`Storage API error (${response.status}): ${text}`)
        }

        return new Uint8Array(await response.arrayBuffer())
    }
}

export class StorageOverrideClient implements StorageClientLike {
    constructor(private readonly _userId: string) {}

    listObjects(
        _prefix: string,
        _options?: { pageSize?: number; pageToken?: string | null },
    ): Promise<{ objects: StorageObject[]; nextPageToken: string | null }> {
        return Promise.resolve({ objects: [], nextPageToken: null })
    }

    downloadObject(_name: string): Promise<Uint8Array> {
        throw new Error(
            'downloadObject not implemented in StorageOverrideClient',
        )
    }
}

export class FirestoreOverrideClient implements FirestoreClientLike {
    private readonly docByPath = new Map<string, FirestoreDoc>()
    private readonly docsByCollectionPath = new Map<string, FirestoreDoc[]>()

    constructor(userId: string, override: MigrationSourceOverride) {
        const source = buildFirestoreDataFromOverride(userId, override)
        const addDoc = (doc: FirestoreDoc) => {
            this.docByPath.set(doc.path, doc)
            const collectionPath = doc.path.split('/').slice(0, -1).join('/')
            const existing = this.docsByCollectionPath.get(collectionPath) ?? []
            existing.push(doc)
            this.docsByCollectionPath.set(collectionPath, existing)
        }

        if (source.userDoc) addDoc(source.userDoc)
        if (source.entitlementsDoc) addDoc(source.entitlementsDoc)

        for (const doc of source.contentEntities) {
            addDoc(doc)
            for (const embeddingDoc of doc.embeddings) {
                addDoc(embeddingDoc)
            }
        }
        for (const doc of source.sharedDataYoutubeTranscriptLanguageDocs)
            addDoc(doc)
        for (const doc of source.contentSourceEntities) addDoc(doc)
        for (const doc of source.tags) addDoc(doc)
        for (const doc of source.tagFolders) {
            addDoc(doc)
            for (const memberDoc of doc.folderMembers) addDoc(memberDoc)
        }
        for (const doc of source.aiChatThreads) {
            addDoc(doc)
            for (const messageDoc of doc.messages) addDoc(messageDoc)
        }
        for (const doc of source.promptTemplates) addDoc(doc)

        for (const [
            collectionPath,
            docs,
        ] of this.docsByCollectionPath.entries()) {
            docs.sort((a, b) => a.id.localeCompare(b.id))
            this.docsByCollectionPath.set(collectionPath, docs)
        }
    }

    getDocument(path: string): Promise<FirestoreDoc | null> {
        return Promise.resolve(this.docByPath.get(path) ?? null)
    }

    listCollectionDocs(path: string): Promise<FirestoreDoc[]> {
        return Promise.resolve([...(this.docsByCollectionPath.get(path) ?? [])])
    }

    listCollectionDocsPage(
        path: string,
        options?: { pageSize?: number; pageToken?: string | null },
    ): Promise<{ docs: FirestoreDoc[]; nextPageToken: string | null }> {
        const pageSize = Math.max(1, Math.min(options?.pageSize ?? 100, 500))
        const docs = this.docsByCollectionPath.get(path) ?? []
        const offset = options?.pageToken
            ? Number.parseInt(options.pageToken, 10)
            : 0
        const safeOffset = Number.isFinite(offset) && offset > 0 ? offset : 0
        const pageDocs = docs.slice(safeOffset, safeOffset + pageSize)
        const nextOffset = safeOffset + pageDocs.length
        const nextPageToken =
            nextOffset < docs.length ? String(nextOffset) : null
        return Promise.resolve({
            docs: [...pageDocs],
            nextPageToken,
        })
    }

    listCollectionDocsPageByTimeWindow(
        path: string,
        options: {
            pageSize?: number
            pageToken?: string | null
            sinceMs?: number | null
            cutoffMs?: number | null
            timestampField?: 'updatedAt' | 'createdAt'
        },
    ): Promise<{ docs: FirestoreDoc[]; nextPageToken: string | null }> {
        const pageSize = Math.max(1, Math.min(options.pageSize ?? 100, 500))
        const timestampField = options.timestampField ?? 'updatedAt'
        const sinceMs = toEpochMs(options.sinceMs)
        const cutoffMs = toEpochMs(options.cutoffMs)
        const docs = [...(this.docsByCollectionPath.get(path) ?? [])]
            .filter((doc) => {
                const tsMs = toEpochMs(doc.data[timestampField])
                if (tsMs == null) {
                    return false
                }
                if (sinceMs != null && tsMs <= sinceMs) {
                    return false
                }
                if (cutoffMs != null && tsMs > cutoffMs) {
                    return false
                }
                return true
            })
            .sort((a, b) => {
                const aTs = toEpochMs(a.data[timestampField]) ?? 0
                const bTs = toEpochMs(b.data[timestampField]) ?? 0
                if (aTs !== bTs) {
                    return aTs - bTs
                }
                return a.path.localeCompare(b.path)
            })

        const offset = options.pageToken
            ? Number.parseInt(options.pageToken, 10)
            : 0
        const safeOffset = Number.isFinite(offset) && offset > 0 ? offset : 0
        const pageDocs = docs.slice(safeOffset, safeOffset + pageSize)
        const nextOffset = safeOffset + pageDocs.length
        const nextPageToken =
            nextOffset < docs.length ? String(nextOffset) : null

        return Promise.resolve({
            docs: [...pageDocs],
            nextPageToken,
        })
    }

    listCollectionIds(documentPath: string): Promise<string[]> {
        const prefix = `${documentPath}/`
        const ids = new Set<string>()
        for (const collectionPath of this.docsByCollectionPath.keys()) {
            if (!collectionPath.startsWith(prefix)) continue
            const remainder = collectionPath.slice(prefix.length)
            if (!remainder || remainder.includes('/')) continue
            ids.add(remainder)
        }
        return Promise.resolve([...ids].sort())
    }
}

export async function readFirestoreUserData(
    firestore: FirestoreRestClient,
    userId: string,
): Promise<FirestoreUserData> {
    const userDocPath = `users/${userId}`
    const userDoc = await firestore.getDocument(userDocPath)
    const collectionIds = await firestore.listCollectionIds(userDocPath)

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

    const [
        contentEntities,
        contentSourceEntities,
        tags,
        tagFolders,
        aiChatThreads,
        promptTemplates,
        entitlementsDoc,
    ] = await Promise.all([
        firestore.listCollectionDocs(`users/${userId}/contentEntities`),
        firestore.listCollectionDocs(`users/${userId}/contentSourceEntities`),
        firestore.listCollectionDocs(`users/${userId}/tags`),
        firestore.listCollectionDocs(`users/${userId}/tagFolders`),
        firestore.listCollectionDocs(`users/${userId}/aiChatThreads`),
        firestore.listCollectionDocs(`users/${userId}/promptTemplates`),
        firestore.getDocument(`users/${userId}/entitlements/current`),
    ])

    const sharedDataYoutubeTranscriptLanguageDocs = (
        await Promise.all(
            contentEntities
                .filter((doc) => doc.data.type === 'youtube')
                .flatMap((doc) =>
                    YOUTUBE_SHARED_TRANSCRIPT_COLLECTION_NAMES.map(
                        (collectionName) =>
                            firestore.listCollectionDocs(
                                `sharedData/transcripts/${collectionName}/${doc.id}/languages`,
                            ),
                    ),
                ),
        )
    ).flat()

    const contentEntitiesWithEmbeddings = await Promise.all(
        contentEntities.map(async (doc) => ({
            ...doc,
            embeddings: await firestore.listCollectionDocs(
                `users/${userId}/contentEntities/${doc.id}/embeddings`,
            ),
        })),
    )

    const foldersWithMembers = await Promise.all(
        tagFolders.map(async (doc) => ({
            ...doc,
            folderMembers: await firestore.listCollectionDocs(
                `users/${userId}/tagFolders/${doc.id}/folderMembers`,
            ),
        })),
    )

    const aiChatThreadsWithMessages = await Promise.all(
        aiChatThreads.map(async (doc) => ({
            ...doc,
            messages: await firestore.listCollectionDocs(
                `users/${userId}/aiChatThreads/${doc.id}/messages`,
            ),
        })),
    )

    return {
        userDoc,
        entitlementsDoc,
        contentEntities: contentEntitiesWithEmbeddings,
        sharedDataYoutubeTranscriptLanguageDocs,
        contentSourceEntities,
        tags,
        tagFolders: foldersWithMembers,
        aiChatThreads: aiChatThreadsWithMessages,
        promptTemplates,
        unknownCollections,
    }
}

export function buildFirestoreDataFromOverride(
    userId: string,
    override: MigrationSourceOverride,
): FirestoreUserData {
    const createDoc = (
        collectionPath: string,
        source: SourceOverrideDoc,
    ): FirestoreDoc => ({
        id: source.id,
        path: `${collectionPath}/${source.id}`,
        data: source.data ?? {},
        createTime: source.createTime,
        updateTime: source.updateTime,
    })

    const userDoc =
        override.userDoc != null
            ? {
                  id: override.userDoc.id ?? userId,
                  path: `users/${userId}`,
                  data: override.userDoc.data ?? {},
                  createTime: override.userDoc.createTime,
                  updateTime: override.userDoc.updateTime,
              }
            : null

    const entitlementsDoc =
        override.entitlementsDoc != null
            ? {
                  id: override.entitlementsDoc.id ?? 'current',
                  path: `users/${userId}/entitlements/current`,
                  data: override.entitlementsDoc.data ?? {},
                  createTime: override.entitlementsDoc.createTime,
                  updateTime: override.entitlementsDoc.updateTime,
              }
            : null

    const contentEntities = (override.contentEntities ?? []).map((doc) => ({
        ...createDoc(`users/${userId}/contentEntities`, doc),
        embeddings: (doc.embeddings ?? []).map((embeddingDoc) =>
            createDoc(
                `users/${userId}/contentEntities/${doc.id}/embeddings`,
                embeddingDoc,
            ),
        ),
    }))

    const sharedDataYoutubeTranscriptLanguageDocs = (
        override.sharedDataYoutubeTranscriptLanguageDocs ?? []
    ).map((doc) => {
        const rawLanguage =
            typeof doc.language === 'string' ? doc.language : doc.id
        const normalizedLanguage = rawLanguage.trim().toLowerCase() || 'en'
        return {
            id: normalizedLanguage,
            path: `sharedData/transcripts/youtubeTranscriptsAndSummaries/${doc.youtubeId}/languages/${normalizedLanguage}`,
            data: doc.data ?? {},
            createTime: doc.createTime,
            updateTime: doc.updateTime,
        }
    })

    const contentSourceEntities = (override.contentSourceEntities ?? []).map(
        (doc) => createDoc(`users/${userId}/contentSourceEntities`, doc),
    )

    const tags = (override.tags ?? []).map((doc) =>
        createDoc(`users/${userId}/tags`, doc),
    )

    const tagFolders = (override.tagFolders ?? []).map((doc) => ({
        ...createDoc(`users/${userId}/tagFolders`, doc),
        folderMembers: (doc.folderMembers ?? []).map((memberDoc) =>
            createDoc(
                `users/${userId}/tagFolders/${doc.id}/folderMembers`,
                memberDoc,
            ),
        ),
    }))

    const aiChatThreads = (override.aiChatThreads ?? []).map((doc) => ({
        ...createDoc(`users/${userId}/aiChatThreads`, doc),
        messages: (doc.messages ?? []).map((msgDoc) =>
            createDoc(
                `users/${userId}/aiChatThreads/${doc.id}/messages`,
                msgDoc,
            ),
        ),
    }))

    const promptTemplates = (override.promptTemplates ?? []).map((doc) =>
        createDoc(`users/${userId}/promptTemplates`, doc),
    )

    return {
        userDoc,
        entitlementsDoc,
        contentEntities,
        sharedDataYoutubeTranscriptLanguageDocs,
        contentSourceEntities,
        tags,
        tagFolders,
        aiChatThreads,
        promptTemplates,
        unknownCollections: override.unknownCollections ?? [],
    }
}
