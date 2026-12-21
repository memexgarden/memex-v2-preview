import {
    MEMEX_PUBLIC_ENDPOINT_PATHS,
    STORAGE_PUBLIC_IMAGE_RENDER_PATH,
    STORAGE_PUBLIC_OBJECT_PATH,
} from '../../self-hosting/types'

// Memex object storage: the storage gateway's HTTP API, which keeps objects in
// an S3-compatible bucket. Results mirror the `{ data, error }` shape the
// storage callers already handle.

export type ObjectStorageTransform = {
    width?: number
    height?: number
    resize?: 'cover' | 'contain' | 'fill'
    quality?: number
    format?: 'origin'
}

export type ObjectStorageBody = ArrayBuffer | Blob | Uint8Array | string

type ObjectUpload = {
    bucket: string
    path: string
    body: ObjectStorageBody
    contentType: string
    upsert?: boolean
    // Canonical PDFs have content-based paths, without the uploader's ID.
    ownerUserId?: string
    pendingSourcePath?: string
}

export class ObjectStorageError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly code?: string,
    ) {
        super(message)
        this.name = 'ObjectStorageError'
    }
}

// Signed uploads go directly from clients to the gateway. Only surface
// known errors here, never a proxy's raw response or the signed URL.
export function getUploadLimitError(
    status: number,
    body: string,
): Error | null {
    if (status !== 413) return null
    let response: unknown
    try {
        response = JSON.parse(body)
    } catch {
        // A proxy can also reject a large request with an HTML response.
        return null
    }
    if (
        response &&
        typeof response === 'object' &&
        'code' in response &&
        response.code === 'StorageQuotaExceeded'
    ) {
        return new ObjectStorageError(
            'This upload would exceed your storage limit. Free up space before uploading.',
            status,
            response.code,
        )
    }
    return null
}

export type ObjectStorageResult<T> =
    | { data: T; error: null }
    | { data: null; error: ObjectStorageError }

export interface ObjectStorageServiceInterface {
    upload(params: ObjectUpload): Promise<ObjectStorageResult<{ path: string }>>
    download(params: {
        bucket: string
        path: string
        transform?: ObjectStorageTransform
    }): Promise<ObjectStorageResult<Blob>>
    remove(params: {
        bucket: string
        paths: string[]
    }): Promise<ObjectStorageResult<unknown[]>>
    move(params: {
        bucket: string
        fromPath: string
        toPath: string
    }): Promise<ObjectStorageResult<{ message: string }>>
    createSignedUrl(params: {
        bucket: string
        path: string
        expiresIn: number
    }): Promise<ObjectStorageResult<{ signedUrl: string }>>
    createSignedUploadUrl(params: {
        bucket: string
        path: string
        upsert?: boolean
    }): Promise<
        ObjectStorageResult<{ signedUrl: string; token: string; path: string }>
    >
    getPublicUrl(params: {
        bucket: string
        path: string
        transform?: ObjectStorageTransform
    }): string
    listBuckets(): Promise<
        ObjectStorageResult<
            Array<{ id: string; name: string; public: boolean }>
        >
    >
}

const DEFAULT_CACHE_CONTROL = 'max-age=3600'

function normalizeObjectPath(path: string): string {
    return path.replace(/^\/|\/$/g, '').replace(/\/+/g, '/')
}

function encodeObjectPath(bucket: string, path: string): string {
    const segments = [bucket, ...normalizeObjectPath(path).split('/')]
    // Every segment must name an object path part, never a relative one.
    if (segments.some((segment) => segment === '.' || segment === '..')) {
        throw new Error('Invalid storage object path')
    }
    return segments.map(encodeURIComponent).join('/')
}

function transformQuery(transform?: ObjectStorageTransform): string {
    if (!transform) return ''
    const query = new URLSearchParams()
    for (const key of [
        'width',
        'height',
        'resize',
        'quality',
        'format',
    ] as const) {
        const value = transform[key]
        if (value !== undefined) query.set(key, String(value))
    }
    const encoded = query.toString()
    return encoded ? `?${encoded}` : ''
}

export class ObjectStorageService implements ObjectStorageServiceInterface {
    constructor(
        private readonly deps: {
            fetch: typeof globalThis.fetch
            // The public origin: signed and public URLs are built from it,
            // and `fetch` routes its storage paths to the storage gateway.
            publicOrigin: string
            serviceKey: string
        },
    ) {}

    private get storageUrl(): string {
        return `${this.deps.publicOrigin.replace(/\/+$/, '')}${MEMEX_PUBLIC_ENDPOINT_PATHS.storage}`
    }

    private async request(
        path: string,
        init: RequestInit = {},
    ): Promise<ObjectStorageResult<Response>> {
        const headers = new Headers(init.headers)
        headers.set('x-memex-key', this.deps.serviceKey)
        headers.set('authorization', `Bearer ${this.deps.serviceKey}`)
        let response: Response
        try {
            response = await this.deps.fetch(`${this.storageUrl}${path}`, {
                ...init,
                headers,
            })
        } catch (error) {
            return {
                data: null,
                error: new ObjectStorageError(
                    error instanceof Error ? error.message : String(error),
                    0,
                    'NetworkError',
                ),
            }
        }
        if (response.ok) return { data: response, error: null }
        const text = await response.text().catch(() => '')
        let body: { message?: string; statusCode?: string; code?: string } = {}
        try {
            body = JSON.parse(text)
        } catch {
            body = { message: text }
        }
        return {
            data: null,
            error: new ObjectStorageError(
                body.message || `Storage request failed (${response.status})`,
                Number(body.statusCode) || response.status,
                body.code,
            ),
        }
    }

    private async json<T>(
        path: string,
        init: RequestInit,
    ): Promise<ObjectStorageResult<T>> {
        const result = await this.request(path, init)
        if (result.error) return result
        return { data: (await result.data.json()) as T, error: null }
    }

    async upload(
        params: ObjectUpload,
    ): Promise<ObjectStorageResult<{ path: string }>> {
        const path = normalizeObjectPath(params.path)
        const result = await this.request(
            `/object/${encodeObjectPath(params.bucket, path)}`,
            {
                method: 'POST',
                headers: {
                    'content-type': params.contentType,
                    'cache-control': DEFAULT_CACHE_CONTROL,
                    'x-upsert': String(params.upsert ?? false),
                    ...(params.ownerUserId && {
                        'x-memex-storage-owner': params.ownerUserId,
                    }),
                    ...(params.pendingSourcePath && {
                        'x-memex-storage-source': encodeURIComponent(
                            params.pendingSourcePath,
                        ),
                    }),
                },
                body: params.body as RequestInit['body'],
            },
        )
        if (result.error) return result
        return { data: { path }, error: null }
    }

    async download(params: {
        bucket: string
        path: string
        transform?: ObjectStorageTransform
    }): Promise<ObjectStorageResult<Blob>> {
        const objectPath = encodeObjectPath(params.bucket, params.path)
        const result = await this.request(
            params.transform
                ? `/render/image/authenticated/${objectPath}${transformQuery(params.transform)}`
                : `/object/${objectPath}`,
        )
        if (result.error) return result
        return { data: await result.data.blob(), error: null }
    }

    remove(params: {
        bucket: string
        paths: string[]
    }): Promise<ObjectStorageResult<unknown[]>> {
        return this.json(`/object/${encodeURIComponent(params.bucket)}`, {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ prefixes: params.paths }),
        })
    }

    move(params: {
        bucket: string
        fromPath: string
        toPath: string
    }): Promise<ObjectStorageResult<{ message: string }>> {
        return this.json('/object/move', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                bucketId: params.bucket,
                sourceKey: normalizeObjectPath(params.fromPath),
                destinationKey: normalizeObjectPath(params.toPath),
            }),
        })
    }

    async createSignedUrl(params: {
        bucket: string
        path: string
        expiresIn: number
    }): Promise<ObjectStorageResult<{ signedUrl: string }>> {
        const result = await this.json<{ signedURL: string }>(
            `/object/sign/${encodeObjectPath(params.bucket, params.path)}`,
            {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ expiresIn: params.expiresIn }),
            },
        )
        if (result.error) return result
        return {
            data: {
                signedUrl: this.storageUrl + result.data.signedURL,
            },
            error: null,
        }
    }

    async createSignedUploadUrl(params: {
        bucket: string
        path: string
        upsert?: boolean
    }): Promise<
        ObjectStorageResult<{ signedUrl: string; token: string; path: string }>
    > {
        const path = normalizeObjectPath(params.path)
        const result = await this.json<{ url: string; token: string }>(
            `/object/upload/sign/${encodeObjectPath(params.bucket, path)}`,
            {
                method: 'POST',
                headers: { 'x-upsert': String(params.upsert ?? false) },
            },
        )
        if (result.error) return result
        const signedUrl = new URL(this.storageUrl + result.data.url)
        return {
            data: {
                signedUrl: signedUrl.toString(),
                token: result.data.token,
                path,
            },
            error: null,
        }
    }

    getPublicUrl(params: {
        bucket: string
        path: string
        transform?: ObjectStorageTransform
    }): string {
        const origin = this.deps.publicOrigin.replace(/\/+$/, '')
        const prefix = params.transform
            ? STORAGE_PUBLIC_IMAGE_RENDER_PATH
            : STORAGE_PUBLIC_OBJECT_PATH
        return `${origin}${prefix}/${encodeObjectPath(params.bucket, params.path)}${transformQuery(params.transform)}`
    }

    listBuckets(): Promise<
        ObjectStorageResult<
            Array<{ id: string; name: string; public: boolean }>
        >
    > {
        return this.json('/bucket', { method: 'GET' })
    }
}
