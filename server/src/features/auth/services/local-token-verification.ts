import {
    MEMEX_PUBLIC_ENDPOINT_PATHS,
    normalizeMemexPublicOrigin,
} from '@app/common/features/self-hosting/endpoints'
import { createPublicKey } from 'node:crypto'
import jwt, { type JwtPayload } from 'jsonwebtoken'
import { captureBackendSentryException } from '../../../runtime/core/process-error-handler'
import { getEnv } from '../../../utils/env'
import {
    getDirectPgPool,
    type DirectPgClient,
} from '../../../utils/direct-pg-pool'

const AUTHENTICATED_AUDIENCE = 'authenticated'
const MAX_JWT_LENGTH = 32_768
const UUID_PATTERN = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

const ACTIVE_SESSION_SQL = `
    SELECT 1
    FROM memex_auth."session" s
    JOIN memex_auth."user" u ON u.id = s."userId"
    WHERE s.id = $1::uuid
      AND s."userId" = $2::uuid
      AND s."expiresAt" > now()
      AND (
          coalesce(u."twoFactorEnabled", false) = false
          OR coalesce(s."memexMfaVerified", false) = true
      )
      AND (
          s."memexProvider" IS NULL
          OR s."memexProvider" = ''
          OR (
              s."memexProvider" = 'anonymous'
              AND coalesce(u."isAnonymous", false) = true
          )
          OR EXISTS (
              SELECT 1
              FROM memex_auth."account" a
              WHERE a."userId" = u.id
                AND CASE a."providerId"
                        WHEN 'credential' THEN 'email'
                        WHEN 'twitter' THEN 'x'
                        ELSE a."providerId"
                    END = CASE s."memexProvider"
                        WHEN 'twitter' THEN 'x'
                        ELSE s."memexProvider"
                    END
          )
      )
    LIMIT 1
`

export type LocalAccessTokenClaimsResult = {
    userId: string | null
    claims: JwtPayload | null
    error: Error | null
}

function isUuid(value: unknown): value is string {
    return typeof value === 'string' && UUID_PATTERN.test(value)
}

function readVerificationKey() {
    return createPublicKey({
        key: Buffer.from(getEnv('MEMEX_AUTH_PUBLIC_KEY'), 'base64'),
        format: 'der',
        type: 'spki',
    })
}

function readAcceptedIssuers(): [string, string] {
    const rawOrigin = getEnv('MEMEX_PUBLIC_ORIGIN').trim()
    if (!rawOrigin) {
        throw new Error('Missing MEMEX_PUBLIC_ORIGIN')
    }
    const publicOrigin = normalizeMemexPublicOrigin(rawOrigin)
    const issuer = new URL(MEMEX_PUBLIC_ENDPOINT_PATHS.authApi, publicOrigin)
        .href
    // TEMPORARY: also accept tokens issued before the API moved to /api/v1.
    // Matches server/services/railway/auth/sessions.mjs.
    const legacyIssuer = new URL('/auth/v1', publicOrigin).href
    return [issuer, legacyIssuer]
}

function getPool() {
    return getDirectPgPool((error) => {
        void captureBackendSentryException(error, {
            context: 'auth:pg-pool',
        })
    })
}

async function hasActiveSession(
    sessionId: string,
    userId: string,
): Promise<boolean> {
    const pool = await getPool()
    let client: DirectPgClient | undefined
    let discard = false
    try {
        client = await pool.connect()
        const result = await client.query<{ '?column?': number }>(
            ACTIVE_SESSION_SQL,
            [sessionId, userId],
        )
        return result.rows.length > 0
    } catch (error) {
        discard = true
        throw error
    } finally {
        client?.release(discard)
    }
}

export async function verifyAccessTokenClaimsLocally(
    accessToken: string,
): Promise<LocalAccessTokenClaimsResult> {
    const token = accessToken.trim()
    if (
        !token ||
        token.length > MAX_JWT_LENGTH ||
        /\s/.test(token) ||
        token.split('.').length !== 3
    ) {
        return {
            userId: null,
            claims: null,
            error: new Error('Invalid JWT structure'),
        }
    }

    try {
        const publicKey = readVerificationKey()
        const acceptedIssuers = readAcceptedIssuers()

        let claims: string | JwtPayload
        try {
            claims = jwt.verify(token, publicKey, {
                algorithms: ['ES256'],
                issuer: acceptedIssuers,
                audience: AUTHENTICATED_AUDIENCE,
            })
        } catch (error) {
            if (error instanceof jwt.JsonWebTokenError) {
                return {
                    userId: null,
                    claims: null,
                    error,
                }
            }
            throw error
        }

        if (!claims || typeof claims !== 'object') {
            return {
                userId: null,
                claims: null,
                error: new Error('Invalid JWT payload'),
            }
        }

        const userId = claims.sub
        const sessionId = claims.session_id
        if (
            claims.role !== 'authenticated' ||
            !Number.isInteger(claims.exp) ||
            !isUuid(userId) ||
            !isUuid(sessionId)
        ) {
            return {
                userId: null,
                claims: null,
                error: new Error('Invalid verified JWT claims'),
            }
        }

        const sessionActive = await hasActiveSession(sessionId, userId)
        if (!sessionActive) {
            return {
                userId: null,
                claims: null,
                error: new Error('Session expired or revoked'),
            }
        }

        return {
            userId,
            claims,
            error: null,
        }
    } catch (caughtError) {
        const error =
            caughtError instanceof Error
                ? caughtError
                : new Error(String(caughtError))
        await captureBackendSentryException(error, {
            context: 'auth:verify-access-token-claims',
        })
        return {
            userId: null,
            claims: null,
            error,
        }
    }
}
