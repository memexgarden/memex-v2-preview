import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import {
    isDemoUserId,
    isLocalLandingDemoApiUrl,
    LANDING_DEMO_ACCOUNT_EMAIL,
    LOCAL_LANDING_DEMO_OWNER_USER_ID,
} from '@app/common/features/demo-mode/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { getEnv } from '../../../utils/env'
import { z } from 'zod'
import {
    createInstanceAuthRequest,
    InstanceAuthError,
    instanceAuthUser,
} from './instance-auth'

const sessionResponse = z.object({
    access_token: z.string().min(1),
    refresh_token: z.string().min(1),
    expires_at: z.number().optional(),
    token_type: z.string(),
    user: instanceAuthUser,
})

function publicAuth(deps: FunctionHandlerDeps) {
    const key = deps.getPublishableKey?.()
    if (!key) throw new Error('Memex public authentication is unavailable')
    const request = createInstanceAuthRequest({ key })
    return async (grantType: 'refresh_token' | 'password', body: object) =>
        sessionResponse.parse(
            await request(`token?grant_type=${grantType}`, {
                method: 'POST',
                body,
            }),
        )
}

function transferableSession(
    session: z.infer<typeof sessionResponse>,
): AuthSessionPayload {
    return {
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        expiresAt: session.expires_at ?? null,
        tokenType: session.token_type,
        providerToken: null,
        providerRefreshToken: null,
    }
}

export async function refreshOwnSession(
    refreshToken: string,
    deps: FunctionHandlerDeps,
): Promise<AuthSessionPayload | null> {
    if (!deps.userId || !refreshToken) return null
    try {
        const session = await publicAuth(deps)('refresh_token', {
            refresh_token: refreshToken,
        })
        return session.user.id === deps.userId
            ? transferableSession(session)
            : null
    } catch (error) {
        if (
            error instanceof InstanceAuthError &&
            error.status &&
            [400, 401, 403, 422].includes(error.status)
        ) {
            return null
        }
        throw error
    }
}

export async function signInToLandingDemo(
    userId: string,
    deps: FunctionHandlerDeps,
): Promise<AuthSessionPayload> {
    if (!isDemoUserId(userId)) throw new Error('Unknown landing demo account')
    const { user, error: lookupError } =
        await deps.services.authAdmin.getUserById(userId)
    if (
        lookupError ||
        user?.email !== LANDING_DEMO_ACCOUNT_EMAIL ||
        user.app_metadata.account_type !== 'demo_readonly'
    ) {
        throw new Error('The read-only landing demo account is unavailable')
    }
    const localFixture =
        getEnv('MEMEX_LANDING_DEMO') !== 'true' &&
        userId === LOCAL_LANDING_DEMO_OWNER_USER_ID &&
        isLocalLandingDemoApiUrl(deps.getApiUrl())
    const password =
        getEnv('LANDING_DEMO_PASSWORD') ||
        (localFixture ? 'memex-local-demo-password' : '')
    if (!password)
        throw new Error('The landing demo password is not configured')

    const session = await publicAuth(deps)('password', {
        email: LANDING_DEMO_ACCOUNT_EMAIL,
        password,
    })
    if (
        session.user.id !== userId ||
        session.user.email !== LANDING_DEMO_ACCOUNT_EMAIL ||
        session.user.app_metadata.account_type !== 'demo_readonly'
    ) {
        throw new Error('The read-only landing demo account could not sign in')
    }
    return transferableSession(session)
}
