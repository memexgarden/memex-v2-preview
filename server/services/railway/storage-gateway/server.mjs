import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import path from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { errors, GatewayError } from './errors.mjs'
import { ImageRenderLogic } from './image-render-logic.mjs'
import { ImageRenderService } from './image-render-service.mjs'
import { StorageGatewayLogic } from './storage-gateway-logic.mjs'
import { StorageQuotaLogic } from './storage-quota-logic.mjs'
import { StorageQuotaService } from './storage-quota-service.mjs'
import { createObjectStore } from './object-store.mjs'
import { readJson, readUpload, sendJson } from './request.mjs'
import { verifySignedToken } from './tokens.mjs'
import { applyBackendNetworkDefaults } from '../../../launcher/network-defaults.mjs'

// Memex Storage Gateway: the storage HTTP API Memex clients and functions use,
// served from one bucket of any S3-compatible object store. Each Memex bucket
// is a key prefix in that S3 bucket: `<memex bucket>/<object name>`.
//
// Public paths: `/api/v1/storage/object/...` and
// `/api/v1/storage/render/image/...`.

const prefix = '/api/v1/storage'
const hash = (value) => createHash('sha256').update(value).digest()

import { BUCKETS, imageProcessingError, VALID_KEY } from './config.mjs'

function parseIntegerParam(searchParams, name) {
    const raw = searchParams.get(name)
    if (raw === null || raw === '') return undefined
    const trimmed = raw.trim()
    if (!/^-?\d+$/.test(trimmed)) {
        throw imageProcessingError(
            400,
            400,
            `Invalid image ${name}: expected an integer`,
        )
    }
    return Number.parseInt(trimmed, 10)
}

function parseTransform(searchParams) {
    const transform = {}
    const width = parseIntegerParam(searchParams, 'width')
    const height = parseIntegerParam(searchParams, 'height')
    const quality = parseIntegerParam(searchParams, 'quality')
    const resize = searchParams.get('resize')?.trim() || undefined
    const format = searchParams.get('format')?.trim() || undefined
    if (width !== undefined) transform.width = width
    if (height !== undefined) transform.height = height
    if (resize !== undefined) transform.resize = resize
    if (quality !== undefined) transform.quality = quality
    if (format !== undefined) transform.format = format
    return transform
}

async function sendRenderedImage({ method, res, head, response }) {
    if (response.status === 304) {
        const headers = {
            'cache-control': head.CacheControl ?? 'no-cache',
        }
        for (const header of ['etag', 'vary', 'last-modified']) {
            const value = response.headers.get(header)
            if (value) headers[header] = value
        }
        if (!headers.etag && head.ETag) headers.etag = head.ETag
        if (!headers['last-modified'] && head.LastModified) {
            headers['last-modified'] = head.LastModified.toUTCString()
        }
        await response.body?.cancel().catch(() => {})
        res.writeHead(304, headers).end()
        return
    }
    if (!response.ok) {
        const rawText = (await response.text().catch(() => '')).trim()
        let message = rawText
        try {
            const parsed = JSON.parse(rawText)
            if (typeof parsed?.error === 'string' && parsed.error.trim()) {
                message = parsed.error.trim()
            } else if (
                typeof parsed?.message === 'string' &&
                parsed.message.trim()
            ) {
                message = parsed.message.trim()
            }
        } catch {
            // Keep raw text when the worker did not return JSON.
        }
        throw imageProcessingError(
            response.status >= 500 ? 500 : 400,
            response.status,
            message,
        )
    }
    const headers = {
        'cache-control': head.CacheControl ?? 'no-cache',
        ...(head.ETag ? { etag: head.ETag } : {}),
        ...(head.LastModified
            ? { 'last-modified': head.LastModified.toUTCString() }
            : {}),
    }
    for (const header of [
        'content-type',
        'content-length',
        'etag',
        'vary',
        'last-modified',
    ]) {
        const value = response.headers.get(header)
        if (value) headers[header] = value
    }
    await sendObjectResponse(res, {
        status: 200,
        headers,
        openBody:
            method === 'HEAD' || !response.body
                ? undefined
                : () => Readable.fromWeb(response.body),
        discardBody: () => response.body?.cancel().catch(() => {}),
    })
}

async function sendObjectResponse(res, result) {
    res.writeHead(result.status, result.headers)
    if (!result.openBody) {
        if (result.discardBody) await result.discardBody()
        res.end()
        return
    }
    const body = result.openBody()
    body.on('error', () => res.destroy())
    if (result.destroyBodyOnClose) {
        res.on('close', () => {
            if (!res.writableFinished) body.destroy()
        })
    }
    body.pipe(res)
}

export function createStorageGatewayHandler(env = process.env) {
    const readOnly = env.MEMEX_STORAGE_READ_ONLY === 'true'
    const authJwtSecret = env.MEMEX_STORAGE_SIGNING_KEY?.trim()
    const storageGatewaySecret =
        env.STORAGE_GATEWAY_SECRET?.trim() ||
        env.MEMEX_STORAGE_GATEWAY_SECRET?.trim() ||
        env.MEMEX_AUTH_GATEWAY_SECRET?.trim()
    const callers = JSON.parse(env.MEMEX_STORAGE_CALLER_HASHES || '{}')

    if (
        !authJwtSecret ||
        authJwtSecret.length < 24 ||
        !storageGatewaySecret ||
        storageGatewaySecret.length < 24 ||
        Object.keys(callers).length === 0
    ) {
        throw new Error('Storage gateway credential is missing')
    }

    const store = createObjectStore(env)
    const backgroundWorkersUrl =
        env.BACKGROUND_WORKERS_URL?.trim().replace(/\/+$/, '') || ''
    const backgroundWorkerServiceToken =
        env.MEMEX_STORAGE_WORKER_TOKEN?.trim() || ''
    if (backgroundWorkersUrl) void new URL(backgroundWorkersUrl)

    const imageRender = new ImageRenderLogic({
        store,
        renderer: new ImageRenderService({
            url: backgroundWorkersUrl,
            token: backgroundWorkerServiceToken,
        }),
    })
    const logic = new StorageGatewayLogic({
        storage: store,
        quota: new StorageQuotaLogic({
            storage: store,
            service: new StorageQuotaService({
                url: backgroundWorkersUrl,
                token: backgroundWorkerServiceToken,
            }),
        }),
        imageRender,
        authJwtSecret,
    })
    const proof = hash(storageGatewaySecret)

    function serviceCaller(req) {
        const bearer = /^Bearer\s+(\S+)$/i.exec(
            req.headers.authorization ?? '',
        )?.[1]
        const projectKey =
            typeof req.headers['x-memex-key'] === 'string'
                ? req.headers['x-memex-key']
                : undefined
        const credential = bearer ?? projectKey
        return credential
            ? callers[hash(credential).toString('hex')]
            : undefined
    }

    function resolveBucket(bucket) {
        const config = BUCKETS.get(bucket)
        if (!config) throw errors.noSuchBucket()
        return config
    }

    function validateObjectName(name) {
        if (
            !name ||
            !VALID_KEY.test(name) ||
            name.startsWith('/') ||
            name.split('/').some((part) => part === '.' || part === '..')
        ) {
            throw errors.invalidKey(name)
        }
        return name
    }

    function decodeObjectName(raw) {
        let name
        try {
            name = decodeURIComponent(raw)
        } catch {
            throw errors.invalidKey(raw)
        }
        return validateObjectName(name)
    }

    function splitBucketPath(rest) {
        const slash = rest.indexOf('/')
        if (slash <= 0) throw errors.routeNotFound('', rest)
        const bucket = rest.slice(0, slash)
        return { bucket, name: decodeObjectName(rest.slice(slash + 1)) }
    }

    async function sendObject(req, res, bucket, name, url) {
        const object = await logic.readObject({
            bucket,
            name,
            isHead: req.method === 'HEAD',
            ifNoneMatch: req.headers['if-none-match'],
            ifModifiedSince: req.headers['if-modified-since'],
            range: req.headers.range,
            download: url.searchParams.get('download'),
        })
        await sendObjectResponse(res, object)
    }

    async function handle(req, res, url) {
        const method = req.method ?? 'GET'
        const pathname = url.pathname.slice(prefix.length) || '/'
        const isRead = method === 'GET' || method === 'HEAD'
        const caller = serviceCaller(req)
        const service = caller && caller !== 'memex_provider'
        const canAccess = (bucket) =>
            caller === 'admin' ||
            (caller &&
                (caller === 'memex_provider') ===
                    (bucket === 'ai-runtime-state'))
        let match

        if (pathname === '/status' && isRead) {
            res.writeHead(200).end()
            return
        }

        if (pathname === '/bucket' && method === 'GET') {
            sendJson(
                res,
                200,
                caller
                    ? [...BUCKETS]
                          .filter(([id]) => canAccess(id))
                          .map(([id, config]) => ({
                              id,
                              name: id,
                              public: config.public,
                          }))
                    : [],
            )
            return
        }

        if ((match = /^\/object\/sign\/(.+)$/.exec(pathname))) {
            const { bucket, name } = splitBucketPath(match[1])
            resolveBucket(bucket)
            if (method === 'POST') {
                if (!canAccess(bucket)) throw errors.noSuchKey()
                const { expiresIn, transform } = await readJson(req)
                if (!Number.isInteger(expiresIn) || expiresIn < 1) {
                    throw errors.invalidRequest(
                        'body/expiresIn must be an integer >= 1',
                    )
                }
                if (transform) {
                    throw errors.invalidRequest(
                        'Signed URLs with image transformations are not supported',
                    )
                }
                const token = await logic.signDownload({
                    bucket,
                    name,
                    expiresIn,
                })
                sendJson(res, 200, {
                    signedURL: `/object/sign/${match[1]}?token=${token}`,
                })
                return
            }
            if (isRead) {
                verifySignedToken(
                    url.searchParams.get('token'),
                    authJwtSecret,
                    bucket,
                    name,
                    'download',
                )
                await sendObject(req, res, bucket, name, url)
                return
            }
        }

        if (readOnly && !isRead) {
            res.writeHead(405).end()
            return
        }

        if ((match = /^\/object\/upload\/sign\/(.+)$/.exec(pathname))) {
            const { bucket, name } = splitBucketPath(match[1])
            resolveBucket(bucket)
            if (method === 'POST') {
                if (!canAccess(bucket)) {
                    throw errors.accessDenied(
                        'new row violates row-level security policy',
                    )
                }
                const upsert = req.headers['x-upsert'] === 'true'
                const token = await logic.signUpload({ bucket, name, upsert })
                sendJson(res, 200, {
                    url: `/object/upload/sign/${match[1]}?token=${token}`,
                    token,
                })
                return
            }
            if (method === 'PUT') {
                const payload = verifySignedToken(
                    url.searchParams.get('token'),
                    authJwtSecret,
                    bucket,
                    name,
                    'upload',
                )
                await logic.putObject({
                    bucket,
                    name,
                    upsert: payload.upsert === true,
                    upload: await readUpload(req, { bucket, name }),
                })
                sendJson(res, 200, { Key: `${bucket}/${name}` })
                return
            }
        }

        if (
            (match = /^\/render\/image\/(public|authenticated)\/(.+)$/.exec(
                pathname,
            )) &&
            isRead
        ) {
            const { bucket, name } = splitBucketPath(match[2])
            const config = resolveBucket(bucket)
            if (
                !config.public &&
                (match[1] === 'public' || !canAccess(bucket))
            ) {
                throw match[1] === 'public'
                    ? errors.noSuchBucket()
                    : errors.noSuchKey()
            }
            const { head, response } = await logic.renderImage({
                bucket,
                name,
                accept:
                    typeof req.headers.accept === 'string'
                        ? req.headers.accept
                        : undefined,
                ifNoneMatch:
                    typeof req.headers['if-none-match'] === 'string'
                        ? req.headers['if-none-match']
                        : undefined,
                readTransform: () => parseTransform(url.searchParams),
                createSignal: () => {
                    const controller = new AbortController()
                    res.on('close', () => {
                        if (!res.writableFinished) controller.abort()
                    })
                    return controller.signal
                },
            })
            await sendRenderedImage({ method, res, head, response })
            return
        }

        if ((match = /^\/object\/public\/(.+)$/.exec(pathname)) && isRead) {
            const { bucket, name } = splitBucketPath(match[1])
            if (!resolveBucket(bucket).public) throw errors.noSuchBucket()
            await sendObject(req, res, bucket, name, url)
            return
        }

        if (pathname === '/object/move' && method === 'POST') {
            if (!service) throw errors.noSuchKey()
            const body = await readJson(req)
            const sourceBucket = String(body.bucketId ?? '')
            const destinationBucket = String(
                body.destinationBucket ?? sourceBucket,
            )
            if (!canAccess(sourceBucket) || !canAccess(destinationBucket))
                throw errors.noSuchKey()
            resolveBucket(sourceBucket)
            resolveBucket(destinationBucket)
            const sourceName = validateObjectName(String(body.sourceKey ?? ''))
            const destinationName = validateObjectName(
                String(body.destinationKey ?? ''),
            )
            await logic.moveObject({
                source: { bucket: sourceBucket, name: sourceName },
                destination: {
                    bucket: destinationBucket,
                    name: destinationName,
                },
            })
            sendJson(res, 200, { message: 'Successfully moved' })
            return
        }

        if (
            (match = /^\/object\/([^/]+)$/.exec(pathname)) &&
            method === 'DELETE'
        ) {
            const bucket = match[1]
            resolveBucket(bucket)
            const { prefixes } = await readJson(req)
            if (!Array.isArray(prefixes) || prefixes.length === 0) {
                throw errors.invalidRequest(
                    'body/prefixes must NOT have fewer than 1 items',
                )
            }
            if (!canAccess(bucket)) {
                sendJson(res, 200, [])
                return
            }
            function* names() {
                for (const prefixValue of prefixes)
                    yield validateObjectName(String(prefixValue))
            }
            const deleted = await logic.deleteObjects({
                bucket,
                names: names(),
            })
            sendJson(res, 200, deleted)
            return
        }

        if ((match = /^\/object\/(?:authenticated\/)?(.+)$/.exec(pathname))) {
            const isAuthenticatedPath = pathname.startsWith(
                '/object/authenticated/',
            )
            const { bucket, name } = splitBucketPath(match[1])
            const config = resolveBucket(bucket)
            if (isRead) {
                if (!config.public && !canAccess(bucket))
                    throw errors.noSuchKey()
                await sendObject(req, res, bucket, name, url)
                return
            }
            if (
                !isAuthenticatedPath &&
                (method === 'POST' || method === 'PUT')
            ) {
                if (!canAccess(bucket)) {
                    throw errors.accessDenied(
                        'new row violates row-level security policy',
                    )
                }
                await logic.putObject({
                    bucket,
                    name,
                    owner: req.headers['x-memex-storage-owner'],
                    sourceName: req.headers['x-memex-storage-source']
                        ? decodeObjectName(
                              req.headers['x-memex-storage-source'],
                          )
                        : undefined,
                    upsert:
                        method === 'PUT' || req.headers['x-upsert'] === 'true',
                    upload: await readUpload(req, { bucket, name }),
                })
                sendJson(res, 200, {
                    Id: randomUUID(),
                    Key: `${bucket}/${name}`,
                })
                return
            }
            if (!isAuthenticatedPath && method === 'DELETE') {
                if (!canAccess(bucket)) throw errors.noSuchKey()
                await logic.deleteObject({ bucket, name })
                sendJson(res, 200, { message: 'Successfully deleted' })
                return
            }
        }

        throw errors.routeNotFound(method, pathname)
    }

    return function handleStorageGatewayRequest(req, res) {
        if (req.url === '/healthz' && req.method === 'GET') {
            res.writeHead(200).end('ok')
            return
        }
        const suppliedProof = req.headers['x-memex-storage-gateway-secret']
        if (
            typeof suppliedProof !== 'string' ||
            !timingSafeEqual(proof, hash(suppliedProof))
        ) {
            res.writeHead(403).end()
            return
        }

        const url = new URL(req.url ?? '/', 'http://storage.invalid')
        if (url.pathname !== prefix && !url.pathname.startsWith(prefix + '/')) {
            res.writeHead(404).end()
            return
        }

        handle(req, res, url).catch((error) => {
            if (res.headersSent) {
                res.destroy()
                return
            }
            if (error instanceof GatewayError) {
                if (
                    error.body.code === 'EntityTooLarge' &&
                    !req.readableEnded
                ) {
                    res.setHeader('connection', 'close')
                }
                sendJson(res, error.httpStatus, error.body)
                return
            }
            console.error('[storage-gateway] request failed:', error)
            sendJson(res, 500, {
                statusCode: '500',
                error: 'Internal',
                message: 'Internal server error',
                code: 'InternalError',
            })
        })
    }
}

export function createStorageGatewayServer(env = process.env) {
    const server = createServer(createStorageGatewayHandler(env))
    // Keep headersTimeout strictly above keepAliveTimeout and bound
    // requestTimeout so large uploads are not cut short.
    server.keepAliveTimeout = 60_000
    server.headersTimeout = 65_000
    server.requestTimeout = 130_000
    return server
}

const isEntrypoint =
    process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isEntrypoint) {
    applyBackendNetworkDefaults()
    process.on('unhandledRejection', (reason) => {
        console.error('[storage-gateway] unhandled promise rejection:', reason)
    })
    process.on('uncaughtExceptionMonitor', (error, origin) => {
        console.error(
            `[storage-gateway] uncaught exception monitor origin=${origin}:`,
            error,
        )
    })

    const server = createStorageGatewayServer(process.env)
    let stopping = false
    async function shutdown() {
        if (stopping) return
        stopping = true
        const closed = once(server, 'close')
        server.close()
        await closed
        process.exit(0)
    }
    process.on('SIGTERM', shutdown)
    process.on('SIGINT', shutdown)

    const host = process.env.HOST?.trim() || '::'
    server.listen({
        port: Number(process.env.PORT ?? 8080),
        host,
        ...(host === '::' ? { ipv6Only: false } : {}),
    })
}
