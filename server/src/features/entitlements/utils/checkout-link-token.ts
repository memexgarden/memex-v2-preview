import { Buffer } from 'node:buffer'
import { Effect } from 'effect'

export type CheckoutLinkClaims = {
    userId: string
    planId: string
    expiresAt: number
}

const encoder = new TextEncoder()

function importKey(
    signingKey: string,
    usage: 'sign' | 'verify',
): Effect.Effect<CryptoKey, unknown> {
    return Effect.tryPromise({
        try: () =>
            crypto.subtle.importKey(
                'raw',
                encoder.encode(signingKey),
                { name: 'HMAC', hash: 'SHA-256' },
                false,
                [usage],
            ),
        catch: (error) => error,
    })
}

/** `<payload>.<HMAC-SHA256 of payload>`, both base64url. */
export function signCheckoutLinkToken(
    claims: CheckoutLinkClaims,
    signingKey: string,
): Effect.Effect<string, unknown> {
    return Effect.gen(function* () {
        const payload = Buffer.from(
            JSON.stringify({
                u: claims.userId,
                p: claims.planId,
                e: claims.expiresAt,
            }),
        ).toString('base64url')
        const key = yield* importKey(signingKey, 'sign')
        const signature = yield* Effect.tryPromise({
            try: () => crypto.subtle.sign('HMAC', key, encoder.encode(payload)),
            catch: (error) => error,
        })
        return `${payload}.${Buffer.from(signature).toString('base64url')}`
    })
}

/** Null when this key did not sign the token, or when it has expired. */
export function verifyCheckoutLinkToken(
    token: string,
    signingKey: string,
    now: number,
): Effect.Effect<CheckoutLinkClaims | null, unknown> {
    return Effect.gen(function* () {
        const [payload, signature, ...rest] = token.split('.')
        if (!payload || !signature || rest.length > 0) return null
        const key = yield* importKey(signingKey, 'verify')
        const valid = yield* Effect.tryPromise({
            try: () =>
                crypto.subtle.verify(
                    'HMAC',
                    key,
                    Buffer.from(signature, 'base64url'),
                    encoder.encode(payload),
                ),
            catch: (error) => error,
        })
        if (!valid) return null
        let decoded: unknown
        try {
            decoded = JSON.parse(Buffer.from(payload, 'base64url').toString())
        } catch {
            return null
        }
        const { u, p, e } = (decoded ?? {}) as Record<string, unknown>
        if (typeof u !== 'string' || typeof p !== 'string') return null
        if (typeof e !== 'number' || e <= now) return null
        return { userId: u, planId: p, expiresAt: e }
    })
}
