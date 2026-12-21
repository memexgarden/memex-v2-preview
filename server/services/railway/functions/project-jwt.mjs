import { createHash, createPublicKey, verify, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'

const MAX_JWT_LENGTH = 32_768
const BASE64URL_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/

function digest(value) {
    return createHash('sha256').update(value).digest()
}

function decodeBase64UrlJson(segment) {
    if (!segment || !BASE64URL_SEGMENT_PATTERN.test(segment)) return null
    try {
        const parsed = JSON.parse(
            Buffer.from(segment, 'base64url').toString('utf8'),
        )
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? parsed
            : null
    } catch {
        return null
    }
}

function verifyUserJwt(token, publicKey, publicOrigin) {
    if (token.length > MAX_JWT_LENGTH) return 'invalid'
    const parts = token.split('.')
    if (parts.length !== 3) return 'invalid'
    const [encodedHeader, encodedPayload, encodedSignature] = parts
    const header = decodeBase64UrlJson(encodedHeader)
    if (header?.alg !== 'ES256' || header.kid !== 'memex-user') return 'invalid'
    if (!encodedSignature || !BASE64URL_SEGMENT_PATTERN.test(encodedSignature)) return 'invalid'
    if (!verify(
        'sha256',
        Buffer.from(`${encodedHeader}.${encodedPayload}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(encodedSignature, 'base64url'),
    )) return 'invalid'

    const payload = decodeBase64UrlJson(encodedPayload)
    if (!payload) return 'invalid'
    if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
        return 'invalid'
    }
    if (payload.role !== 'authenticated' || payload.aud !== 'authenticated') {
        return 'invalid'
    }

    const now = Date.now() / 1000
    if (
        typeof payload.exp !== 'number' ||
        !Number.isFinite(payload.exp) ||
        !(payload.exp > now)
    ) {
        return 'invalid'
    }
    if (
        payload.nbf != null &&
        (typeof payload.nbf !== 'number' ||
            !Number.isFinite(payload.nbf) ||
            !(payload.nbf <= now))
    ) {
        return 'invalid'
    }

    if (publicOrigin) {
        let expectedIssuers
        try {
            // TEMPORARY: /auth/v1 is the issuer of tokens from before the API
            // moved to /api/v1. Remove after the switch.
            expectedIssuers = ['/api/v1/auth', '/auth/v1'].map(
                (path) => new URL(path, publicOrigin).href,
            )
        } catch {
            return 'invalid'
        }
        if (!expectedIssuers.includes(payload.iss)) return 'invalid'
    }

    return 'valid'
}

export function readProjectJwtConfig(env) {
    // Current keys and named keys used when rotating a project's API credentials.
    const keys = [
        env.MEMEX_ANON_KEY,
        env.ANON_KEY,
        env.MEMEX_SERVICE_ROLE_KEY,
        env.MEMEX_PUBLISHABLE_KEY,
        ...Object.values(JSON.parse(env.MEMEX_PUBLISHABLE_KEYS || '{}')),
    ].filter((key) => typeof key === 'string' && key.length > 0)
    return {
        keyHashes: [
            ...keys.map(digest),
            ...JSON.parse(env.MEMEX_FUNCTION_CALLER_HASHES).map(hash => Buffer.from(hash, 'hex')),
        ],
        publicOrigin: env.MEMEX_PUBLIC_ORIGIN,
        publicKey: createPublicKey({
            key: Buffer.from(env.MEMEX_AUTH_PUBLIC_KEY, 'base64'), format: 'der', type: 'spki',
        }),
    }
}

function isProjectKey(key, keyHashes) {
    if (!key) return false
    const hash = digest(key)
    if (!keyHashes.some((candidate) => timingSafeEqual(candidate, hash)))
        return false
    if (key.startsWith('mx_publishable_') || key.startsWith('mx_secret_'))
        return true
    // A configured legacy anon/service key is itself a signed JWT. Only the
    // exact configured token matches above, and its time bounds still apply.
    try {
        const payload = JSON.parse(
            Buffer.from(key.split('.')[1], 'base64url').toString('utf8'),
        )
        const now = Date.now() / 1000
        return (
            key.split('.').length === 3 &&
            (payload.exp == null ||
                (typeof payload.exp === 'number' && payload.exp > now)) &&
            (payload.nbf == null ||
                (typeof payload.nbf === 'number' && payload.nbf <= now))
        )
    } catch {
        return false
    }
}

export async function verifyProjectRequest(request, config) {
    const { keyHashes, publicOrigin, publicKey } = config
    if (request.method === 'OPTIONS') return
    const authorization = request.headers.get('authorization')
    const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1]
    const apiKey = request.headers.get('x-memex-key')
    if (
        isProjectKey(token, keyHashes) ||
        (authorization === null &&
            apiKey?.startsWith('mx_') &&
            isProjectKey(apiKey, keyHashes))
    )
        return
    if (token && verifyUserJwt(token, publicKey, publicOrigin) === 'valid') return
    return Response.json(
        {
            code: 401,
            message:
                authorization || apiKey
                    ? 'Invalid JWT'
                    : 'Missing authorization header',
        },
        { status: 401 },
    )
}
