import type { ResolveSharedInviteOutput } from '@app/common/features/sharing/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { resolvePublicSharedInvite } from '../../sharing/utils'
import { resolveAuthUserEmailForProfile } from '../utils/anonymous-email'

export type InitializeUserPayload = {
    providerId?: unknown
    providerToken?: unknown
    sharedInviteKey?: unknown
    clientTimeZone?: unknown
}

export type InitializeUserOutput = {
    ok: boolean
    sharedInvite?: ResolveSharedInviteOutput
}

function normalizeXProviderId(providerId: unknown): 'twitter' | null {
    return providerId === 'twitter' || providerId === 'x' ? 'twitter' : null
}

function normalizeTimeZone(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null
    }

    const trimmed = value.trim()
    if (!trimmed || trimmed.length > 64) {
        return null
    }

    try {
        return (
            Intl.DateTimeFormat('en-US', {
                timeZone: trimmed,
            }).resolvedOptions().timeZone || trimmed
        )
    } catch {
        return null
    }
}

function normalizeSignupIpAddress(value: string | null): string | null {
    const candidate = value
        ?.split(',')
        .map((part) => part.trim())
        .find((part) => part.length > 0)

    if (!candidate || candidate.length > 128) {
        return null
    }

    return candidate
}

function normalizeForwardedIpAddress(value: string | null): string | null {
    const forwardedFor = value
        ?.split(',')
        .map((entry) =>
            entry
                .split(';')
                .map((part) => part.trim())
                .find((part) => part.toLowerCase().startsWith('for=')),
        )
        .find((part): part is string => typeof part === 'string')

    if (!forwardedFor) {
        return null
    }

    return normalizeSignupIpAddress(
        forwardedFor.slice('for='.length).replace(/^"|"$/g, ''),
    )
}

function getSignupIpAddress(request: Request): {
    ipAddress: string | null
    source: string | null
} {
    const headers = ['cf-connecting-ip', 'x-real-ip', 'x-forwarded-for']

    for (const headerName of headers) {
        const ipAddress = normalizeSignupIpAddress(
            request.headers.get(headerName),
        )
        if (ipAddress) {
            return { ipAddress, source: headerName }
        }
    }

    const forwardedIpAddress = normalizeForwardedIpAddress(
        request.headers.get('forwarded'),
    )
    if (forwardedIpAddress) {
        return { ipAddress: forwardedIpAddress, source: 'forwarded' }
    }

    return { ipAddress: null, source: null }
}

export class AuthLogic {
    constructor(private readonly deps: FunctionHandlerDeps) {}

    async initializeUser(
        payload: InitializeUserPayload | undefined,
    ): Promise<InitializeUserOutput | Response> {
        const { storage, services, userId } = this.deps
        if (!userId) throw new Error('Authentication required')

        const { user, error } = await services.authAdmin.getUserById(userId)
        if (error) {
            console.error(
                'Failed to get user by ID:',
                JSON.stringify(error, null, 2),
            )
            throw new Error(
                `Failed to get user: ${error.message || JSON.stringify(error)}`,
            )
        }
        if (!user) throw new Error('User not found')

        const email = resolveAuthUserEmailForProfile(user)
        const metadata = user.user_metadata ?? {}
        const clientTimeZone =
            normalizeTimeZone(payload?.clientTimeZone) ??
            normalizeTimeZone(metadata.memex_client_time_zone)
        const signupIpAddress = getSignupIpAddress(this.deps.request)
        const providerId = normalizeXProviderId(payload?.providerId)
        const providerToken =
            providerId === 'twitter' &&
            typeof payload?.providerToken === 'string'
                ? payload.providerToken
                : null
        const sharedInviteKey =
            typeof payload?.sharedInviteKey === 'string'
                ? payload.sharedInviteKey.trim()
                : ''

        const initializeUserPromise =
            this.deps.userInitializationWorkflow.initializeUser({
                storage,
                services,
                email,
                userId,
                now: Date.now(),
                name: metadata.full_name ?? metadata.name,
                picture: metadata.avatar_url ?? metadata.picture,
                likelyTimeZone: clientTimeZone,
                likelyTimeZoneSource: clientTimeZone ? 'browser' : null,
                signupIpAddress: signupIpAddress.ipAddress,
                signupIpAddressSource: signupIpAddress.source,
                xProfileSetup: {
                    apply: (input) =>
                        this.deps.usersWorkflow.xProfileSetup.apply(input),
                    providerId,
                    providerToken,
                },
                backgroundTaskTracker: this.deps.backgroundTaskTracker,
            })
        const sharedInvitePromise = sharedInviteKey
            ? (async () => {
                  const sharedInvite = await resolvePublicSharedInvite({
                      publicToken: sharedInviteKey,
                      deps: this.deps,
                      createGrantForRequester: true,
                  })

                  if (!sharedInvite) {
                      throw new Error('Invalid shared invite key')
                  }

                  return sharedInvite
              })()
            : Promise.resolve(undefined)

        const [initializeResult, sharedInviteResult] = await Promise.allSettled(
            [initializeUserPromise, sharedInvitePromise],
        )

        if (initializeResult.status === 'rejected') {
            throw initializeResult.reason
        }

        if (sharedInviteResult.status === 'rejected') {
            throw sharedInviteResult.reason
        }

        return {
            ok: true,
            ...(sharedInviteResult.value
                ? { sharedInvite: sharedInviteResult.value }
                : {}),
        }
    }
}
