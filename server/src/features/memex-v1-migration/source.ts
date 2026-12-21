import { createSign } from 'node:crypto'

import {
    MEMEX_V1_FIREBASE_PROJECT_ID,
    MEMEX_V1_SOURCE_COLLECTIONS,
    type MemexV1Document,
    type MemexV1SourceCollection,
    type MemexV1SourceSnapshot,
} from './contracts'

type FetchLike = typeof fetch

export interface MemexV1StoredWebHtmlServiceInterface {
    readStoredWebHtml(
        legacyFirebaseUid: string,
        sourceId: string,
    ): Promise<string | null>
}

type ServiceAccount = {
    projectId: string
    clientEmail: string
    privateKey: string
}

type FirebaseIdToken = {
    token: string
    expiresAt: number
}

function base64UrlJson(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function isSafeOpaqueId(value: string, maxLength: number): boolean {
    return (
        value.length >= 1 &&
        value.length <= maxLength &&
        [...value].every((character) => {
            const codePoint = character.codePointAt(0) ?? 0
            return codePoint >= 32 && codePoint !== 127
        })
    )
}

function decodeFirestoreValue(
    value: Record<string, unknown> | undefined,
): unknown {
    if (!value || 'nullValue' in value) return null
    if ('booleanValue' in value) return Boolean(value.booleanValue)
    if ('integerValue' in value) {
        const parsed = Number(value.integerValue)
        return Number.isSafeInteger(parsed) ? parsed : value.integerValue
    }
    if ('doubleValue' in value) return Number(value.doubleValue)
    if ('timestampValue' in value) return value.timestampValue
    if ('stringValue' in value) return value.stringValue
    if ('bytesValue' in value) return value.bytesValue
    if ('referenceValue' in value) return value.referenceValue
    if ('arrayValue' in value) {
        const values = (
            value.arrayValue as {
                values?: Array<Record<string, unknown>>
            }
        ).values
        return (values ?? []).map((item) => decodeFirestoreValue(item))
    }
    if ('mapValue' in value) {
        const fields = (
            value.mapValue as {
                fields?: Record<string, Record<string, unknown>>
            }
        ).fields
        return Object.fromEntries(
            Object.entries(fields ?? {}).map(([key, child]) => [
                key,
                decodeFirestoreValue(child),
            ]),
        )
    }
    return value
}

function decodeFirestoreFields(
    fields: Record<string, Record<string, unknown>> | undefined,
): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(fields ?? {}).map(([key, value]) => [
            key,
            decodeFirestoreValue(value),
        ]),
    )
}

function documentId(name: string): string {
    return name.split('/').at(-1) ?? ''
}

function decodeDocument(
    collection: MemexV1SourceCollection,
    legacyFirebaseUid: string,
    item: {
        name?: string
        fields?: Record<string, Record<string, unknown>>
        createTime?: string
        updateTime?: string
    },
): MemexV1Document {
    const name = item.name ?? ''
    const id = documentId(name)
    return {
        collection,
        id,
        path: `${collection}/${legacyFirebaseUid}/objects/${id}`,
        createTime: item.createTime ?? null,
        updateTime: item.updateTime ?? null,
        data: decodeFirestoreFields(item.fields),
    }
}

export function parseMemexV1ServiceAccount(raw: string): ServiceAccount {
    const parsed = JSON.parse(raw) as {
        project_id?: unknown
        client_email?: unknown
        private_key?: unknown
    }
    if (
        parsed.project_id !== MEMEX_V1_FIREBASE_PROJECT_ID ||
        typeof parsed.client_email !== 'string' ||
        typeof parsed.private_key !== 'string'
    ) {
        throw new Error(
            `V1 service account must belong to ${MEMEX_V1_FIREBASE_PROJECT_ID}`,
        )
    }
    return {
        projectId: parsed.project_id,
        clientEmail: parsed.client_email,
        privateKey: parsed.private_key.replaceAll('\\n', '\n'),
    }
}

export async function createServiceAccountAccessToken(
    serviceAccount: ServiceAccount,
    fetchImpl: FetchLike = fetch,
): Promise<string> {
    if (serviceAccount.projectId !== MEMEX_V1_FIREBASE_PROJECT_ID) {
        throw new Error('Refusing to authenticate a non-V1 Firebase project')
    }
    const now = Math.floor(Date.now() / 1000)
    const unsigned = `${base64UrlJson({ alg: 'RS256', typ: 'JWT' })}.${base64UrlJson(
        {
            iss: serviceAccount.clientEmail,
            scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/devstorage.read_only',
            aud: 'https://oauth2.googleapis.com/token',
            iat: now,
            exp: now + 3600,
        },
    )}`
    const signature = createSign('RSA-SHA256')
        .update(unsigned)
        .end()
        .sign(serviceAccount.privateKey)
        .toString('base64url')
    const response = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: `${unsigned}.${signature}`,
        }),
    })
    const body = (await response.json().catch(() => ({}))) as {
        access_token?: unknown
        error?: unknown
    }
    if (!response.ok || typeof body.access_token !== 'string') {
        throw new Error(
            `Unable to authenticate V1 Firestore reader (${response.status})`,
        )
    }
    return body.access_token
}

export async function createFirebaseIdToken(params: {
    serviceAccount: ServiceAccount
    apiKey: string
    legacyFirebaseUid: string
    fetchImpl?: FetchLike
}): Promise<FirebaseIdToken> {
    if (
        params.serviceAccount.projectId !== MEMEX_V1_FIREBASE_PROJECT_ID ||
        !params.apiKey.trim()
    ) {
        throw new Error('V1 Firebase client authentication is not configured')
    }
    if (!isSafeOpaqueId(params.legacyFirebaseUid, 128)) {
        throw new Error('Invalid V1 Firebase UID')
    }

    const now = Math.floor(Date.now() / 1_000)
    const unsigned = `${base64UrlJson({ alg: 'RS256', typ: 'JWT' })}.${base64UrlJson(
        {
            iss: params.serviceAccount.clientEmail,
            sub: params.serviceAccount.clientEmail,
            aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
            iat: now,
            exp: now + 3_600,
            uid: params.legacyFirebaseUid,
        },
    )}`
    const signature = createSign('RSA-SHA256')
        .update(unsigned)
        .end()
        .sign(params.serviceAccount.privateKey)
        .toString('base64url')
    const customToken = `${unsigned}.${signature}`
    const exchangeUrl = new URL(
        'https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken',
    )
    exchangeUrl.searchParams.set('key', params.apiKey)
    const response = await (params.fetchImpl ?? fetch)(exchangeUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: customToken, returnSecureToken: true }),
        signal: AbortSignal.timeout(30_000),
    })
    const body = (await response.json().catch(() => ({}))) as {
        idToken?: unknown
        expiresIn?: unknown
    }
    if (!response.ok || typeof body.idToken !== 'string') {
        throw new Error(
            `Unable to create a V1 Firebase session (${response.status})`,
        )
    }
    const expiresInSeconds = Number(body.expiresIn)
    return {
        token: body.idToken,
        expiresAt:
            Date.now() +
            (Number.isFinite(expiresInSeconds) ? expiresInSeconds : 3_600) *
                1_000,
    }
}

function isEntityDocument(document: MemexV1Document): boolean {
    return document.data.collection == null
}

export class MemexV1FirestoreSource implements MemexV1StoredWebHtmlServiceInterface {
    private accessToken: string | null = null
    private accessTokenRequest: Promise<string> | null = null
    private readonly firebaseIdTokens = new Map<string, FirebaseIdToken>()

    async readAnnotationImage(
        sourceId: string,
    ): Promise<{ bytes: Uint8Array; contentType: string }> {
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sourceId)) {
            throw new Error('Invalid V1 annotation image ID')
        }
        // V1 CloudflareImageSupportBackend's production IMAGE_GET_ROUTE.
        // Image IDs come only from this user's verified Firestore annotations.
        const url = new URL(
            'https://cloudfare-memex.memex.workers.dev/images/get',
        )
        url.searchParams.set('id', sourceId)
        const response = await (this.config.fetchImpl ?? fetch)(url, {
            signal: AbortSignal.timeout(30_000),
        })
        if (!response.ok)
            throw new Error(
                `V1 annotation image ${sourceId} download failed (${response.status})`,
            )
        const contentType =
            response.headers.get('content-type')?.split(';')[0] ?? ''
        if (!contentType.startsWith('image/'))
            throw new Error(
                `V1 annotation image ${sourceId} returned non-image content`,
            )
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (!bytes.length)
            throw new Error(`V1 annotation image ${sourceId} is empty`)
        return { bytes, contentType }
    }

    constructor(
        private readonly config: {
            projectId: string
            getAccessToken: () => Promise<string>
            getFirebaseIdToken?: (
                legacyFirebaseUid: string,
            ) => Promise<FirebaseIdToken>
            pdfStorageWorkerUrl?: string
            fetchImpl?: FetchLike
        },
    ) {
        if (config.projectId !== MEMEX_V1_FIREBASE_PROJECT_ID) {
            throw new Error(
                `Refusing migration source project ${config.projectId}; expected ${MEMEX_V1_FIREBASE_PROJECT_ID}`,
            )
        }
    }

    private async getFirebaseIdToken(
        legacyFirebaseUid: string,
    ): Promise<string> {
        const cached = this.firebaseIdTokens.get(legacyFirebaseUid)
        if (cached && cached.expiresAt - Date.now() > 5 * 60_000) {
            return cached.token
        }
        if (!this.config.getFirebaseIdToken) {
            throw new Error('V1 Firebase user authentication is not configured')
        }
        const fresh = await this.config.getFirebaseIdToken(legacyFirebaseUid)
        this.firebaseIdTokens.set(legacyFirebaseUid, fresh)
        return fresh.token
    }

    async readStoredPdf(
        legacyFirebaseUid: string,
        uploadId: string,
    ): Promise<Uint8Array> {
        if (!isSafeOpaqueId(uploadId, 256)) {
            throw new Error('Invalid V1 PDF upload ID')
        }
        const workerUrl = this.config.pdfStorageWorkerUrl?.trim()
        if (!workerUrl) {
            throw new Error('V1 PDF storage worker is not configured')
        }
        const fetchImpl = this.config.fetchImpl ?? fetch
        const idToken = await this.getFirebaseIdToken(legacyFirebaseUid)
        const tokenResponse = await fetchImpl(
            `https://us-central1-${MEMEX_V1_FIREBASE_PROJECT_ID}.cloudfunctions.net/pdfUploads-requestDownload`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${idToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ data: { uploadId } }),
                signal: AbortSignal.timeout(30_000),
            },
        )
        const tokenBody = (await tokenResponse.json().catch(() => ({}))) as {
            result?: { error?: unknown; token?: unknown }
            data?: { error?: unknown; token?: unknown }
        }
        const tokenResult = tokenBody.result ?? tokenBody.data
        if (
            !tokenResponse.ok ||
            !tokenResult ||
            tokenResult.error != null ||
            typeof tokenResult.token !== 'string'
        ) {
            const reason =
                typeof tokenResult?.error === 'string'
                    ? `: ${tokenResult.error}`
                    : ''
            throw new Error(
                `V1 PDF download authorization failed (${tokenResponse.status})${reason}`,
            )
        }

        const downloadUrl = new URL('/retrieve-pdf', workerUrl)
        downloadUrl.searchParams.set('token', tokenResult.token)
        const response = await fetchImpl(downloadUrl, {
            signal: AbortSignal.timeout(120_000),
        })
        if (!response.ok) {
            throw new Error(`V1 PDF download failed (${response.status})`)
        }
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (!bytes.length) throw new Error('V1 stored PDF is empty')
        if (
            !Buffer.from(bytes.subarray(0, 1_024)).includes(
                Buffer.from('%PDF-'),
            )
        ) {
            throw new Error('V1 stored PDF has an invalid PDF signature')
        }
        return bytes
    }

    async readStoredWebHtml(
        legacyFirebaseUid: string,
        sourceId: string,
    ): Promise<string | null> {
        if (
            !isSafeOpaqueId(legacyFirebaseUid, 128) ||
            legacyFirebaseUid.includes('/') ||
            !isSafeOpaqueId(sourceId, 256) ||
            sourceId.includes('/')
        ) {
            throw new Error('Invalid V1 stored web HTML identity')
        }
        // V1 personal-cloud stores HTML by the owner's metadata ID, not URL.
        const objectPath = `u/${legacyFirebaseUid}/docContent/${sourceId}`
        const url =
            `https://firebasestorage.googleapis.com/v0/b/${MEMEX_V1_FIREBASE_PROJECT_ID}.appspot.com/o/` +
            `${encodeURIComponent(objectPath)}?alt=media`
        const idToken = await this.getFirebaseIdToken(legacyFirebaseUid)
        const response = await (this.config.fetchImpl ?? fetch)(url, {
            headers: { Authorization: `Firebase ${idToken}` },
            signal: AbortSignal.timeout(30_000),
        })
        if (response.status === 404) return null
        if (!response.ok) {
            throw new Error(
                `V1 stored web HTML download failed (${response.status})`,
            )
        }
        const contentType = response.headers
            .get('content-type')
            ?.split(';')[0]
            .trim()
            .toLowerCase()
        if (
            contentType !== 'application/x-memex-html-body' &&
            contentType !== 'text/html' &&
            contentType !== 'text/plain'
        ) {
            throw new Error('V1 stored web content is not HTML')
        }
        const html = (await response.text()).replaceAll('\u0000', '').trim()
        return html || null
    }

    private async getAccessToken(): Promise<string> {
        if (this.accessToken) return this.accessToken
        this.accessTokenRequest ??= this.config.getAccessToken()
        try {
            this.accessToken = await this.accessTokenRequest
            return this.accessToken
        } finally {
            this.accessTokenRequest = null
        }
    }

    private async request(
        url: string,
        signal?: AbortSignal,
    ): Promise<Response> {
        const fetchImpl = this.config.fetchImpl ?? fetch
        const accessToken = await this.getAccessToken()
        let response = await fetchImpl(url, {
            headers: { Authorization: `Bearer ${accessToken}` },
            signal,
        })
        if (response.status === 401) {
            if (this.accessToken === accessToken) this.accessToken = null
            const refreshedAccessToken = await this.getAccessToken()
            response = await fetchImpl(url, {
                headers: { Authorization: `Bearer ${refreshedAccessToken}` },
                signal,
            })
        }
        return response
    }

    async listCollection(
        legacyFirebaseUid: string,
        collection: MemexV1SourceCollection,
        options: { maxDocuments?: number } = {},
    ): Promise<MemexV1Document[]> {
        if (!MEMEX_V1_SOURCE_COLLECTIONS.includes(collection)) {
            throw new Error(`V1 collection is not allowlisted: ${collection}`)
        }
        const maxDocuments = Math.max(
            1,
            Math.min(options.maxDocuments ?? Number.MAX_SAFE_INTEGER, 50_000),
        )
        const baseUrl =
            `https://firestore.googleapis.com/v1/projects/${MEMEX_V1_FIREBASE_PROJECT_ID}` +
            `/databases/(default)/documents/${collection}/${encodeURIComponent(
                legacyFirebaseUid,
            )}/objects`
        const documents: MemexV1Document[] = []
        let pageToken: string | null = null
        while (documents.length < maxDocuments) {
            const query = new URLSearchParams({
                pageSize: String(
                    Math.min(1_000, maxDocuments - documents.length),
                ),
            })
            if (pageToken) query.set('pageToken', pageToken)
            const response = await this.request(`${baseUrl}?${query}`)
            const body = (await response.json().catch(() => ({}))) as {
                documents?: Array<{
                    name?: string
                    fields?: Record<string, Record<string, unknown>>
                    createTime?: string
                    updateTime?: string
                }>
                nextPageToken?: string
                error?: { message?: string }
            }
            if (!response.ok) {
                throw new Error(
                    `Failed to read V1 ${collection} (${response.status}): ${body.error?.message ?? 'unknown Firestore error'}`,
                )
            }
            const page = (body.documents ?? []).map((item) =>
                decodeDocument(collection, legacyFirebaseUid, item),
            )
            documents.push(...page)
            pageToken = body.nextPageToken ?? null
            if (!pageToken || page.length === 0) break
        }
        return documents.slice(0, maxDocuments)
    }

    async readSnapshot(
        legacyFirebaseUid: string,
        options: { maxDocumentsPerCollection?: number } = {},
    ): Promise<MemexV1SourceSnapshot> {
        const entries = await Promise.all(
            MEMEX_V1_SOURCE_COLLECTIONS.map(async (collection) => {
                const documents = await this.listCollection(
                    legacyFirebaseUid,
                    collection,
                    {
                        maxDocuments: options.maxDocumentsPerCollection,
                    },
                )
                return [collection, documents] as const
            }),
        )
        const documentsByCollection = Object.fromEntries(
            entries,
        ) as MemexV1SourceSnapshot['documentsByCollection']
        return {
            projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
            legacyFirebaseUid,
            documentsByCollection,
            readCounts: Object.fromEntries(
                entries.map(([collection, documents]) => [
                    collection,
                    documents.length,
                ]),
            ) as MemexV1SourceSnapshot['readCounts'],
        }
    }

    static entityDocuments(documents: MemexV1Document[]): MemexV1Document[] {
        return documents.filter(isEntityDocument)
    }
}
