import { randomBytes, timingSafeEqual } from 'node:crypto'
import {
    createServer,
    type IncomingHttpHeaders,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import {
    AI_RUNTIME_SOURCE_PROTOCOL_HEADER,
    AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
    AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
    parseAiRuntimeSourceRegistrationEnvelope,
} from '@app/common/features/ai-runtime/sources'
import { createMemexSourcePackets } from '@app/common/features/ai-runtime/memex-source-packets'
import { formatAiRuntimeSourcesAsYAML } from '@app/common/features/ai-runtime/source-prompt'
import { MEMEX_ACTION_CATALOG } from '@app/common/features/agent-actions'
import type {
    AgentSource,
    AgentSourceAnnotation,
} from '@app/common/features/page-interactions/cloud-functions/types'

import type { RegisteredSourceDelta } from './source-registry'
import { ProviderExecutionSourceRegistry } from './source-registry'
import {
    getLocalMcpResponse,
    isSupportedMcpProtocolVersion,
} from './mcp-discovery'

const LOOPBACK_HOST = '127.0.0.1'
const LOOPBACK_PATH = '/mcp'
const DEFAULT_CAPABILITY_TTL_MS = 35 * 60_000
const MAX_REQUEST_BODY_BYTES = 1024 * 1024
const MAX_JSON_RESPONSE_BYTES = 5 * 1024 * 1024
const ALLOWED_METHODS = new Set(['GET', 'POST', 'DELETE'])
const FORWARDED_REQUEST_HEADERS = [
    'accept',
    'content-type',
    'last-event-id',
    'mcp-protocol-version',
    'mcp-session-id',
] as const
const FORWARDED_RESPONSE_HEADERS = [
    'cache-control',
    'content-type',
    'mcp-session-id',
] as const

type JsonRecord = Record<string, unknown>

export function isLoopbackAddress(value: string | undefined): boolean {
    return (
        value === '127.0.0.1' || value === '::1' || value === '::ffff:127.0.0.1'
    )
}

function isLoopbackHostname(hostname: string): boolean {
    const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase()
    return (
        normalized === '127.0.0.1' ||
        normalized === '::1' ||
        normalized === 'localhost'
    )
}

function isRecord(value: unknown): value is JsonRecord {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function writeText(
    response: ServerResponse,
    status: number,
    text: string,
): void {
    response.writeHead(status, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
    })
    response.end(text)
}

function readHeader(
    headers: IncomingHttpHeaders,
    name: string,
): string | undefined {
    const value = headers[name]
    return Array.isArray(value) ? value[0] : value
}

async function readRequestBody(request: IncomingMessage): Promise<Buffer> {
    const declaredLength = Number(readHeader(request.headers, 'content-length'))
    if (
        Number.isFinite(declaredLength) &&
        declaredLength > MAX_REQUEST_BODY_BYTES
    ) {
        throw new Error('request_too_large')
    }
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += buffer.length
        if (size > MAX_REQUEST_BODY_BYTES) {
            throw new Error('request_too_large')
        }
        chunks.push(buffer)
    }
    return Buffer.concat(chunks)
}

function isSourceActionCall(request: unknown): boolean {
    if (!isRecord(request) || request.method !== 'tools/call') return false
    const params = isRecord(request.params) ? request.params : {}
    const args = isRecord(params.arguments) ? params.arguments : {}
    const actionId =
        typeof args.actionId === 'string' ? args.actionId.trim() : ''
    if (!actionId) return false
    const action = MEMEX_ACTION_CATALOG.find(
        (candidate) => candidate.id === actionId,
    )
    return Boolean(
        action?.sourceProjection && params.name === action.api.mcpToolName,
    )
}

function classifySourceActionRequest(
    request: unknown,
): 'ordinary' | 'single_source' | 'source_batch' {
    if (Array.isArray(request)) {
        return request.some(isSourceActionCall) ? 'source_batch' : 'ordinary'
    }
    return isSourceActionCall(request) ? 'single_source' : 'ordinary'
}

function copyAllowedRequestHeaders(
    incoming: IncomingHttpHeaders,
    upstream: URL,
    authorization: string,
): Headers {
    const headers = new Headers()
    for (const name of FORWARDED_REQUEST_HEADERS) {
        const value = readHeader(incoming, name)
        if (value) headers.set(name, value)
    }
    headers.set('authorization', authorization)
    headers.set('host', upstream.host)
    headers.set(
        AI_RUNTIME_SOURCE_PROTOCOL_HEADER,
        String(AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION),
    )
    return headers
}

function getSourcePayload(value: unknown): {
    sources: AgentSource[]
    annotations: AgentSourceAnnotation[]
} {
    if (!isRecord(value) || !Array.isArray(value.sources)) {
        throw new Error('source_result_invalid')
    }
    if (!Array.isArray(value.annotations)) {
        throw new Error('source_result_invalid')
    }
    for (const source of value.sources) {
        if (
            !isRecord(source) ||
            typeof source.contentEntityId !== 'string' ||
            typeof source.title !== 'string' ||
            typeof source.url !== 'string' ||
            !Array.isArray(source.chunks)
        ) {
            throw new Error('source_result_invalid')
        }
        for (const chunk of source.chunks) {
            if (
                !isRecord(chunk) ||
                typeof chunk.contentEntityId !== 'string' ||
                typeof chunk.text !== 'string' ||
                typeof chunk.url !== 'string'
            ) {
                throw new Error('source_result_invalid')
            }
        }
    }
    for (const annotation of value.annotations) {
        if (
            !isRecord(annotation) ||
            typeof annotation.contentEntityId !== 'string' ||
            typeof annotation.sourceContentEntityId !== 'string' ||
            typeof annotation.text !== 'string'
        ) {
            throw new Error('source_result_invalid')
        }
    }
    return {
        sources: value.sources as AgentSource[],
        annotations: value.annotations as AgentSourceAnnotation[],
    }
}

async function transformSourceResponse(
    body: unknown,
    registry: ProviderExecutionSourceRegistry,
): Promise<{ body: JsonRecord; effect?: RegisteredSourceDelta }> {
    if (!isRecord(body)) {
        throw new Error('source_response_invalid')
    }
    if ('error' in body && body.result === undefined) {
        return { body }
    }
    if (!isRecord(body.result)) {
        throw new Error('source_response_invalid')
    }
    const result = body.result
    if (result.isError === true) {
        return { body }
    }
    const meta = isRecord(result._meta) ? result._meta : undefined
    const envelope = meta?.[AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY]
    if (envelope === undefined) {
        throw new Error('source_envelope_missing')
    }
    const parsedEnvelope = parseAiRuntimeSourceRegistrationEnvelope(envelope)
    const sourcePayload = getSourcePayload(result.structuredContent)
    const sourcePackets = parsedEnvelope.sourcePackets
        ? parsedEnvelope.sourcePackets
        : parsedEnvelope.sourceIds?.length
          ? await createMemexSourcePackets(sourcePayload)
          : []
    if (parsedEnvelope.sourceIds) {
        const registeredIds = new Set(sourcePackets.map((packet) => packet.id))
        if (
            registeredIds.size !== parsedEnvelope.sourceIds.length ||
            parsedEnvelope.sourceIds.some((id) => !registeredIds.has(id))
        ) {
            throw new Error('source_envelope_mismatch')
        }
    }
    const effect = registry.register({
        ...parsedEnvelope,
        sourceIds: undefined,
        sourcePackets,
    })
    const sourceContext = formatAiRuntimeSourcesAsYAML({
        sourcePackets,
        registeredSourcePackets: registry.packets,
    })
    const structuredContent = Object.fromEntries(
        Object.entries(result.structuredContent as JsonRecord).filter(
            ([key]) => key !== 'sources' && key !== 'annotations',
        ),
    )
    const publicMeta = meta
        ? Object.fromEntries(
              Object.entries(meta).filter(
                  ([key]) =>
                      key !== AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
              ),
          )
        : undefined
    return {
        effect,
        body: {
            ...body,
            result: {
                ...result,
                content: [{ type: 'text', text: sourceContext }],
                structuredContent: Object.keys(structuredContent).length
                    ? structuredContent
                    : undefined,
                ...(publicMeta && Object.keys(publicMeta).length
                    ? { _meta: publicMeta }
                    : { _meta: undefined }),
            },
        },
    }
}

async function transformSourceSseResponse(
    value: string,
    registry: ProviderExecutionSourceRegistry,
): Promise<{ body: string; effects: RegisteredSourceDelta[] }> {
    const newline = value.includes('\r\n') ? '\r\n' : '\n'
    const normalized = value.replace(/\r\n/g, '\n')
    const effects: RegisteredSourceDelta[] = []
    const events: string[] = []
    for (const event of normalized.split('\n\n')) {
        const lines = event.split('\n')
        const dataIndexes = lines.flatMap((line, index) =>
            line.startsWith('data:') ? [index] : [],
        )
        if (dataIndexes.length === 0) {
            events.push(event)
            continue
        }
        const data = dataIndexes
            .map((index) => lines[index]!.slice(5).replace(/^ /, ''))
            .join('\n')
        if (!data.trim() || data.trim() === '[DONE]') {
            events.push(event)
            continue
        }
        const parsed = JSON.parse(data) as unknown
        if (!isRecord(parsed) || !isRecord(parsed.result)) {
            events.push(event)
            continue
        }
        const transformed = await transformSourceResponse(parsed, registry)
        if (transformed.effect) {
            effects.push(transformed.effect)
        }
        const firstDataIndex = dataIndexes[0]
        events.push(
            lines
                .flatMap((line, index) => {
                    if (index === firstDataIndex) {
                        return [`data: ${JSON.stringify(transformed.body)}`]
                    }
                    return dataIndexes.includes(index) ? [] : [line]
                })
                .join('\n'),
        )
    }
    return { body: events.join(newline + newline), effects }
}

export class ExecutionMcpProxy {
    private readonly capability = randomBytes(32).toString('base64url')
    private readonly expiresAt: number
    private readonly upstream: URL
    private server?: Server
    private revoked = false
    private port?: number
    // Last failure of the MCP transport (not of a tool), kept until the run
    // reads it for the failed tool call it caused.
    private transportFailure?: string

    private constructor(
        private readonly params: {
            executionId: string
            upstreamMcpUrl: string
            upstreamAuthorization: string
            grantedScopes: readonly string[]
            registry: ProviderExecutionSourceRegistry
            onSourceEffect: (effect: RegisteredSourceDelta) => Promise<void>
            fetch: typeof fetch
            now: () => number
            ttlMs: number
        },
    ) {
        this.upstream = new URL(params.upstreamMcpUrl)
        const allowedProtocol =
            this.upstream.protocol === 'https:' ||
            (this.upstream.protocol === 'http:' &&
                isLoopbackHostname(this.upstream.hostname))
        if (
            !allowedProtocol ||
            this.upstream.username ||
            this.upstream.password ||
            this.upstream.search ||
            this.upstream.hash
        ) {
            throw new Error(
                'Provider MCP upstream must be a fixed credential-free HTTPS URL (or loopback HTTP URL)',
            )
        }
        this.expiresAt = params.now() + params.ttlMs
    }

    static async start(params: {
        executionId: string
        upstreamMcpUrl: string
        upstreamAuthorization: string
        grantedScopes: readonly string[]
        registry: ProviderExecutionSourceRegistry
        onSourceEffect: (effect: RegisteredSourceDelta) => Promise<void>
        fetch?: typeof fetch
        now?: () => number
        ttlMs?: number
    }): Promise<ExecutionMcpProxy> {
        const proxy = new ExecutionMcpProxy({
            ...params,
            fetch: params.fetch ?? fetch,
            now: params.now ?? Date.now,
            ttlMs: params.ttlMs ?? DEFAULT_CAPABILITY_TTL_MS,
        })
        await proxy.listen()
        return proxy
    }

    get url(): string {
        if (!this.port) throw new Error('Provider MCP proxy is not listening')
        return `http://${LOOPBACK_HOST}:${this.port}${LOOPBACK_PATH}`
    }

    get authorizationHeader(): string {
        return `Bearer ${this.capability}`
    }

    revoke(): void {
        this.revoked = true
    }

    takeTransportFailure(): string | undefined {
        const failure = this.transportFailure
        this.transportFailure = undefined
        return failure
    }

    private writeTransportFailure(
        response: ServerResponse,
        status: number,
        text: string,
    ): void {
        this.transportFailure = `${text} (HTTP ${status})`
        writeText(response, status, text)
    }

    async close(): Promise<void> {
        this.revoke()
        const server = this.server
        this.server = undefined
        if (!server) return
        await new Promise<void>((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()))
            server.closeAllConnections()
        })
    }

    private async listen(): Promise<void> {
        const server = createServer((request, response) => {
            void this.handle(request, response).catch((error: unknown) => {
                if (
                    response.destroyed &&
                    error instanceof Error &&
                    error.name === 'AbortError'
                ) {
                    return
                }
                console.error('[provider-runtime] mcp_proxy_request_failed', {
                    executionId: this.params.executionId,
                    method: request.method,
                    url: request.url,
                    error:
                        error instanceof Error ? error.message : String(error),
                })
                if (!response.headersSent && !response.destroyed) {
                    this.writeTransportFailure(
                        response,
                        502,
                        'MCP proxy request failed',
                    )
                } else {
                    response.destroy()
                }
            })
        })
        this.server = server
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject)
            server.listen(0, LOOPBACK_HOST, () => {
                server.off('error', reject)
                const address = server.address()
                if (!address || typeof address === 'string') {
                    reject(new Error('Provider MCP proxy has no TCP address'))
                    return
                }
                this.port = address.port
                resolve()
            })
        })
    }

    private hasValidCapability(request: IncomingMessage): boolean {
        if (
            this.revoked ||
            this.params.now() >= this.expiresAt ||
            !isLoopbackAddress(request.socket.remoteAddress)
        ) {
            return false
        }
        const authorization = readHeader(request.headers, 'authorization')
        if (!authorization) return false
        const actual = Buffer.from(authorization)
        const expected = Buffer.from(this.authorizationHeader)
        return (
            actual.length === expected.length &&
            timingSafeEqual(actual, expected)
        )
    }

    private async handle(
        request: IncomingMessage,
        response: ServerResponse,
    ): Promise<void> {
        if (!this.hasValidCapability(request)) {
            this.writeTransportFailure(response, 401, 'Unauthorized')
            return
        }
        if (request.url !== LOOPBACK_PATH) {
            writeText(response, 404, 'Not Found')
            return
        }
        const method = request.method ?? ''
        if (!ALLOWED_METHODS.has(method)) {
            writeText(response, 405, 'Method Not Allowed')
            return
        }
        const protocolVersion = readHeader(
            request.headers,
            'mcp-protocol-version',
        )
        if (
            protocolVersion &&
            !isSupportedMcpProtocolVersion(protocolVersion)
        ) {
            writeText(response, 400, 'Unsupported MCP protocol version')
            return
        }
        if (method === 'GET') {
            writeText(
                response,
                405,
                'MCP notifications stream is not available',
            )
            return
        }
        if (method === 'DELETE') {
            response.writeHead(200, { 'Cache-Control': 'no-store' })
            response.end()
            return
        }
        if (
            method === 'POST' &&
            readHeader(request.headers, 'content-type')
                ?.split(';', 1)[0]
                ?.trim()
                .toLowerCase() !== 'application/json'
        ) {
            writeText(response, 415, 'Unsupported Media Type')
            return
        }

        let body: Buffer | undefined
        try {
            body =
                method === 'POST' ? await readRequestBody(request) : undefined
        } catch {
            writeText(response, 413, 'Payload Too Large')
            return
        }
        let sourceActionRequest: ReturnType<
            typeof classifySourceActionRequest
        > = 'ordinary'
        let rpcRequest: unknown
        try {
            rpcRequest = body ? JSON.parse(body.toString('utf8')) : undefined
            sourceActionRequest = classifySourceActionRequest(rpcRequest)
        } catch {
            writeText(response, 400, 'Invalid JSON-RPC request')
            return
        }
        const localResponse = getLocalMcpResponse(
            rpcRequest,
            this.params.grantedScopes,
        )
        if (localResponse) {
            const accept = readHeader(request.headers, 'accept') ?? ''
            if (
                !accept.includes('application/json') ||
                !accept.includes('text/event-stream')
            ) {
                writeText(
                    response,
                    406,
                    'JSON and SSE response types are required',
                )
                return
            }
            response.writeHead(localResponse.status, {
                ...(localResponse.body
                    ? { 'Content-Type': 'application/json' }
                    : {}),
                'Cache-Control': 'no-store',
            })
            response.end(
                localResponse.body
                    ? JSON.stringify(localResponse.body)
                    : undefined,
            )
            return
        }
        if (sourceActionRequest === 'source_batch') {
            writeText(
                response,
                400,
                'Batched source-producing MCP actions are not supported',
            )
            return
        }
        const isSourceAction = sourceActionRequest === 'single_source'
        if (response.destroyed) return
        const abort = new AbortController()
        // An accepted source action must finish so its effects can be recorded.
        if (!isSourceAction) {
            response.once('close', () => {
                if (!response.writableFinished) abort.abort()
            })
        }
        const upstreamResponse = await this.params.fetch(this.upstream, {
            method,
            headers: copyAllowedRequestHeaders(
                request.headers,
                this.upstream,
                this.params.upstreamAuthorization,
            ),
            body,
            redirect: 'manual',
            signal: abort.signal,
        })
        if (upstreamResponse.status >= 300 && upstreamResponse.status < 400) {
            await upstreamResponse.body?.cancel()
            this.writeTransportFailure(
                response,
                502,
                'MCP upstream redirect rejected',
            )
            return
        }
        if (!upstreamResponse.ok) {
            console.error('[provider-runtime] mcp_proxy_upstream_failed', {
                executionId: this.params.executionId,
                status: upstreamResponse.status,
            })
            await upstreamResponse.body?.cancel()
            this.writeTransportFailure(
                response,
                upstreamResponse.status,
                'MCP upstream failed',
            )
            return
        }
        const responseHeaders: Record<string, string> = {}
        for (const name of FORWARDED_RESPONSE_HEADERS) {
            const value = upstreamResponse.headers.get(name)
            if (value) responseHeaders[name] = value
        }
        const contentType = upstreamResponse.headers.get('content-type') ?? ''
        const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase()
        if (!isSourceAction) {
            response.writeHead(upstreamResponse.status, responseHeaders)
            if (!upstreamResponse.body) {
                response.end()
                return
            }
            const upstreamBody = Readable.fromWeb(upstreamResponse.body)
            upstreamBody.once('error', () => {
                // Pipeline also destroys the upstream body when the client disconnects.
                if (!response.destroyed) {
                    this.transportFailure =
                        'MCP upstream response stream failed'
                }
            })
            await pipeline(upstreamBody, response, { signal: abort.signal })
            return
        }
        if (
            mediaType !== 'application/json' &&
            mediaType !== 'text/event-stream'
        ) {
            await upstreamResponse.body?.cancel()
            this.writeTransportFailure(
                response,
                502,
                'MCP upstream source response unsupported',
            )
            return
        }
        const chunks: Uint8Array[] = []
        let size = 0
        if (upstreamResponse.body) {
            const reader = upstreamResponse.body.getReader()
            try {
                while (true) {
                    const { done, value } = await reader.read()
                    if (done) break
                    size += value.byteLength
                    if (size > MAX_JSON_RESPONSE_BYTES) {
                        await reader.cancel()
                        this.writeTransportFailure(
                            response,
                            502,
                            'MCP upstream response too large',
                        )
                        return
                    }
                    chunks.push(value)
                }
            } finally {
                reader.releaseLock()
            }
        }
        const buffer = Buffer.concat(chunks, size)
        let publicBody: string
        if (mediaType === 'text/event-stream') {
            const transformed = await transformSourceSseResponse(
                buffer.toString('utf8'),
                this.params.registry,
            )
            for (const effect of transformed.effects) {
                await this.params.onSourceEffect(effect)
            }
            publicBody = transformed.body
        } else {
            const parsed = JSON.parse(buffer.toString('utf8')) as unknown
            const transformed = await transformSourceResponse(
                parsed,
                this.params.registry,
            )
            if (transformed.effect) {
                await this.params.onSourceEffect(transformed.effect)
            }
            publicBody = JSON.stringify(transformed.body)
        }
        if (response.destroyed) return
        response.writeHead(upstreamResponse.status, {
            ...responseHeaders,
            'Content-Type': contentType,
            'Content-Length': Buffer.byteLength(publicBody),
        })
        response.end(publicBody)
    }
}
