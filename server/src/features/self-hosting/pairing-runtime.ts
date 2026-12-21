import {
    memexCreatePairingCodeRequestSchema,
    memexExchangePairingCodeRequestSchema,
} from '@app/common/features/self-hosting/pairing'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { SelfHostedServerConfig } from './config'
import { RequestBodyError, bearerToken, readJsonBody, writeJson } from './http'
import { createInstanceAuthService } from './instance-auth-service'

type PendingPairingCode = {
    instanceId: string
    nonceHash: Buffer
    accessToken: string
    refreshToken: string
    expiresAt: number | null
    expiresAtMs: number
}

function digest(value: string): Buffer {
    return createHash('sha256').update(value).digest()
}

function equalDigest(expected: Buffer, value: string): boolean {
    return timingSafeEqual(expected, digest(value))
}

function requestOrigin(request: IncomingMessage): string | null {
    const value = request.headers.origin
    return Array.isArray(value) ? (value[0] ?? null) : (value ?? null)
}

export function createExtensionPairingRuntime(config: SelfHostedServerConfig) {
    const pendingCodes = new Map<string, PendingPairingCode>()
    const auth = createInstanceAuthService(config)

    const prune = (now = Date.now()) => {
        for (const [codeHash, value] of pendingCodes) {
            if (value.expiresAtMs <= now) pendingCodes.delete(codeHash)
        }
    }

    const assertAllowedOrigin = (request: IncomingMessage) => {
        const origin = requestOrigin(request)
        const allowed = new Set([
            ...config.allowedCorsOrigins,
            ...config.allowedExtensionOrigins,
        ])
        if (origin && !allowed.has(origin)) {
            throw new RequestBodyError('Request origin is not allowed', 403)
        }
    }

    return {
        async handle(params: {
            request: IncomingMessage
            response: ServerResponse
            url: URL
        }): Promise<boolean> {
            const createPath = '/api/auth/extension-pairing/code'
            const exchangePath = '/api/auth/extension-pairing/exchange'
            if (
                params.url.pathname !== createPath &&
                params.url.pathname !== exchangePath
            ) {
                return false
            }

            try {
                assertAllowedOrigin(params.request)
                if (params.request.method !== 'POST') {
                    writeJson(params.response, 405, {
                        error: 'method_not_allowed',
                    })
                    return true
                }

                prune()
                if (params.url.pathname === createPath) {
                    const body = memexCreatePairingCodeRequestSchema.parse(
                        await readJsonBody(params.request),
                    )
                    if (body.instanceId !== config.discovery.instanceId) {
                        throw new RequestBodyError(
                            'Pairing request targets another instance',
                            400,
                        )
                    }
                    if (
                        !config.allowedExtensionIds.includes(body.extensionId)
                    ) {
                        throw new RequestBodyError(
                            'Extension is not allowed by this instance',
                            403,
                        )
                    }

                    const authorizationToken = bearerToken(params.request)
                    if (
                        !authorizationToken ||
                        authorizationToken !== body.session.accessToken
                    ) {
                        throw new RequestBodyError(
                            'Authenticated session does not match the request',
                            401,
                        )
                    }
                    if (!(await auth.readUser(authorizationToken))) {
                        throw new RequestBodyError(
                            'The session is invalid',
                            401,
                        )
                    }

                    if (pendingCodes.size >= 1000) {
                        throw new RequestBodyError(
                            'Too many pending pairing requests',
                            429,
                        )
                    }
                    const code = randomBytes(32).toString('base64url')
                    const expiresAtMs = Date.now() + config.pairingTtlMs
                    pendingCodes.set(digest(code).toString('hex'), {
                        instanceId: body.instanceId,
                        nonceHash: digest(body.nonce),
                        accessToken: body.session.accessToken,
                        refreshToken: body.session.refreshToken,
                        expiresAt: body.session.expiresAt,
                        expiresAtMs,
                    })
                    writeJson(params.response, 201, {
                        code,
                        expiresAt: expiresAtMs,
                    })
                    return true
                }

                const body = memexExchangePairingCodeRequestSchema.parse(
                    await readJsonBody(params.request),
                )
                const codeHash = digest(body.code).toString('hex')
                const pending = pendingCodes.get(codeHash)
                pendingCodes.delete(codeHash)
                if (
                    !pending ||
                    pending.expiresAtMs <= Date.now() ||
                    pending.instanceId !== body.instanceId ||
                    !equalDigest(pending.nonceHash, body.nonce)
                ) {
                    throw new RequestBodyError(
                        'Pairing code is invalid or expired',
                        400,
                    )
                }

                writeJson(params.response, 200, {
                    accessToken: pending.accessToken,
                    refreshToken: pending.refreshToken,
                    expiresAt: pending.expiresAt,
                })
                return true
            } catch (error) {
                if (error instanceof RequestBodyError) {
                    writeJson(params.response, error.statusCode, {
                        error: 'extension_pairing_failed',
                        message: error.message,
                    })
                    return true
                }
                if (error && typeof error === 'object' && 'issues' in error) {
                    writeJson(params.response, 400, {
                        error: 'invalid_pairing_request',
                        message: 'Pairing request fields are invalid',
                    })
                    return true
                }
                throw error
            }
        },
    }
}
