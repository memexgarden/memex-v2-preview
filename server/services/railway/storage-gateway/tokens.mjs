import { createHmac, timingSafeEqual } from 'node:crypto'
import { errors } from './errors.mjs'

const base64UrlJson = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url')

export function signJwt(payload, secret, expiresInSeconds) {
    const now = Math.floor(Date.now() / 1000)
    const message = `${base64UrlJson({ alg: 'HS256', typ: 'JWT' })}.${base64UrlJson(
        { ...payload, iat: now, exp: now + expiresInSeconds },
    )}`
    return `${message}.${createHmac('sha256', secret).update(message).digest('base64url')}`
}

// Returns the payload of an HS256 JWT signed with the secret, or throws.
export function verifyJwt(token, secret) {
    const parts = typeof token === 'string' ? token.split('.') : []
    if (parts.length !== 3) throw new Error('Invalid Compact JWS')
    let header
    let payload
    try {
        header = JSON.parse(Buffer.from(parts[0], 'base64url').toString())
        payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString())
    } catch {
        throw new Error('Invalid Compact JWS')
    }
    if (header?.alg !== 'HS256') throw new Error('Unsupported JWT algorithm')
    const expected = createHmac('sha256', secret)
        .update(`${parts[0]}.${parts[1]}`)
        .digest()
    const supplied = Buffer.from(parts[2], 'base64url')
    if (
        supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected)
    ) {
        throw new Error('signature verification failed')
    }
    if (typeof payload?.exp !== 'number' || payload.exp * 1000 < Date.now()) {
        throw new Error('"exp" claim timestamp check failed')
    }
    return payload
}

export function verifySignedToken(token, secret, bucket, name, scope) {
    if (!token) {
        throw errors.invalidRequest(
            "querystring must have required property 'token'",
        )
    }
    let payload
    try {
        payload = verifyJwt(token, secret)
    } catch (error) {
        throw errors.invalidJwt(error.message)
    }
    // Tokens without a scope claim come from earlier storage versions.
    const validScope =
        scope === 'upload'
            ? payload.scope === 'upload' ||
              (payload.scope === undefined && 'upsert' in payload)
            : payload.scope === 'download' ||
              (payload.scope === undefined && !('upsert' in payload))
    if (!validScope) {
        throw errors.invalidSignature(`Token is not scoped for ${scope}`)
    }
    if (payload.url !== `${bucket}/${name}`) {
        throw errors.invalidSignature()
    }
    return payload
}
