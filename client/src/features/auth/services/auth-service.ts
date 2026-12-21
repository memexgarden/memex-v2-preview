import { isResponseObject } from '@app/common/utils/response-object'
import {
    parseInstanceSettings,
    parseTwoFactorStatus,
    parseTwoFactorEnrollment,
} from './instance-response-parser'
import type {
    AuthSessionPayload,
    OAuthProviderId,
} from '@app/common/features/auth/services/types'
import type { CompletedOAuthSessionPayload } from '@app/common/features/auth/services/types'
import type { AppAuthServiceInterface } from './types'
import {
    normalizeOAuthProviderId,
    toAuthSessionPayload,
    toAuthUser,
} from './memex-auth-payload'
import { accessTokenSessionId, authForDataClient } from './memex-auth-client'
import {
    EXTENSION_SESSION_LINK_MISSING_CODE,
    EXTENSION_SESSION_LINK_PATH,
    EXTENSION_SESSION_LINK_SESSION_PATH,
} from '@app/common/features/auth/extension-session-link'
import type { CommonDataClient } from '@app/common/storage/database-client-types'
import { resolveMemexPublicEndpoints } from '@app/common/features/self-hosting/endpoints'
import { withAuthTimeout } from '../utils/with-auth-timeout'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { completeOAuthCallback } from '@/features/auth/services/oauth-callback'
import {
    installInstanceSession,
    createInstanceAuthRequest,
    InstanceAuthRequestError,
    readSecondFactorChallenge,
    type InstanceAuthDeps,
} from './instance-api'
export type Deps = InstanceAuthDeps & { db: CommonDataClient }
const ANONYMOUS_SIGNUP_EMAIL_DOMAIN = 'memex.garden'
const buildAnonymousSignupMetadataEmail = (): string =>
    `anonymous-${generateUUID()}@${ANONYMOUS_SIGNUP_EMAIL_DOMAIN}`
const providerForRequest = (providerId: OAuthProviderId): string => {
    if (providerId === 'chatgpt') return 'custom:memex-chatgpt'
    if (providerId === 'claude') return 'custom:memex-claude'
    if (providerId === 'grok') return 'custom:memex-grok'
    return providerId === 'twitter' ? 'x' : providerId
}

const withSkipGoogleYoutubeAutoImportParam = (
    redirectTo: string,
    shouldSkip: boolean | undefined,
): string => {
    if (!shouldSkip) {
        return redirectTo
    }
    const url = new URL(redirectTo)
    url.searchParams.set('skipGoogleYoutubeAutoImport', '1')
    return url.toString()
}
export class AuthService implements AppAuthServiceInterface {
    private readonly requestInstanceAuth: ReturnType<
        typeof createInstanceAuthRequest
    >

    constructor(private readonly deps: Deps) {
        this.requestInstanceAuth = createInstanceAuthRequest(deps)
    }

    private get auth() {
        return authForDataClient(this.deps.db)
    }

    authStateReady: AppAuthServiceInterface['authStateReady'] = async () => {
        const session = await withAuthTimeout(
            this.auth.getSession(),
            'Auth state bootstrap',
        )
        if (!session) return

        try {
            await withAuthTimeout(
                this.requestInstanceAuth('user', {
                    accessToken: session.access_token,
                }),
                'Auth session validation',
            )
        } catch (error) {
            if (
                !(error instanceof InstanceAuthRequestError) ||
                (error.status !== 401 && error.code !== 'session_not_found')
            )
                throw error

            await this.auth.handleRejectedSession(session.access_token)
        }
    }

    getCurrentSession: AppAuthServiceInterface['getCurrentSession'] = async (
        params,
    ) => {
        const session = await withAuthTimeout(
            this.auth.getSession(),
            'Auth session lookup',
        )
        if (params && session?.user.id !== params.userId) return null
        return session ? toAuthSessionPayload(session) : null
    }

    getCurrentUser: AppAuthServiceInterface['getCurrentUser'] = async () => {
        const session = await withAuthTimeout(
            this.auth.getSession(),
            'Auth session lookup',
        )
        return toAuthUser(session?.user ?? null)
    }

    getCurrentUserWithAccessToken: AppAuthServiceInterface['getCurrentUserWithAccessToken'] =
        async () => {
            const session = await withAuthTimeout(
                this.auth.getSession(),
                'Auth session lookup',
            )
            if (!session) return null
            const user = toAuthUser(session.user)
            return user ? { ...user, accessToken: session.access_token } : null
        }

    onAuthStateChanged: AppAuthServiceInterface['onAuthStateChanged'] = (cb) =>
        this.auth.subscribe((session) => cb(toAuthUser(session?.user ?? null)))

    authWithEmailAndPassword: AppAuthServiceInterface['authWithEmailAndPassword'] =
        async (email, password, method, context) => {
            const signup = method === 'signup'
            const { user, session } = await this.auth.signIn(
                signup ? 'signup' : 'token?grant_type=password',
                {
                    email,
                    password,
                    gotrue_meta_security: {},
                    ...(signup && {
                        data: context?.clientTimeZone
                            ? { memex_client_time_zone: context.clientTimeZone }
                            : {},
                        code_challenge: null,
                        code_challenge_method: null,
                    }),
                },
                !signup,
            )
            return {
                ...toAuthUser(user)!,
                accessToken: session?.access_token,
            }
        }

    signInWithPasswordOrChallenge: AppAuthServiceInterface['signInWithPasswordOrChallenge'] =
        async (email, password) => {
            // The request adapter preserves a 401 with a second-factor challenge.
            // The extension returns that challenge across its RPC.
            const result = await this.requestInstanceAuth(
                'token?grant_type=password',
                {
                    body: { email, password },
                    allowSecondFactor: true,
                },
            )
            const pending = readSecondFactorChallenge(result)
            if (pending) return { challenge: pending.challenge }
            const { user } = await installInstanceSession(this.auth, result)
            return { user }
        }
    signInWithSecondFactor: AppAuthServiceInterface['signInWithSecondFactor'] =
        async (verification) => {
            const result = await this.requestInstanceAuth(
                'token?grant_type=mfa',
                { body: verification },
            )
            return installInstanceSession(this.auth, result)
        }
    getTwoFactorStatus: AppAuthServiceInterface['getTwoFactorStatus'] =
        async () => {
            const session = await this.getCurrentSession()
            const unavailable = {
                available: false,
                enabled: false,
                requiresPassword: false,
            }
            if (!session) return unavailable
            const settings = await parseInstanceSettings(
                await this.requestInstanceAuth('settings'),
            )
            if (settings.memex_auth_provider !== 'better-auth')
                return unavailable
            return parseTwoFactorStatus(
                await this.requestInstanceAuth('mfa/status', {
                    accessToken: session.accessToken,
                }),
            )
        }
    private async requestFactorChange(path: string, body: object) {
        const session = await this.getCurrentSession()
        if (!session) throw new Error('Sign in to change two-factor settings.')
        return this.requestInstanceAuth(`mfa/${path}`, {
            body,
            accessToken: session.accessToken,
        })
    }
    enableTwoFactor: AppAuthServiceInterface['enableTwoFactor'] = async (
        password,
    ) =>
        parseTwoFactorEnrollment(
            await this.requestFactorChange('enable', { password }),
        )
    verifyTwoFactorEnrollment: AppAuthServiceInterface['verifyTwoFactorEnrollment'] =
        async (code) => {
            const result = await this.requestFactorChange('verify-enrollment', {
                code,
            })
            await installInstanceSession(this.auth, result)
        }
    disableTwoFactor: AppAuthServiceInterface['disableTwoFactor'] = async (
        password,
    ) => {
        const result = await this.requestFactorChange('disable', { password })
        await installInstanceSession(this.auth, result)
    }
    resetPasswordWithToken: AppAuthServiceInterface['resetPasswordWithToken'] =
        async (token, password) => {
            await this.requestInstanceAuth('reset-password', {
                body: { token, password },
            })
        }
    loginWithOAuth: AppAuthServiceInterface['loginWithOAuth'] = async (
        _providerId,
        payload,
    ) => this.loginWithCustomToken(payload)

    fetchSignInMethodsForEmail: AppAuthServiceInterface['fetchSignInMethodsForEmail'] =
        async (_email) => []
    sendPasswordResetEmail: AppAuthServiceInterface['sendPasswordResetEmail'] =
        async (email) => {
            const { authUrl } = resolveMemexPublicEndpoints(
                this.deps.getApiUrl(),
            )
            const query = new URLSearchParams({
                redirect_to: `${authUrl}?mode=recovery`,
            })
            await this.requestInstanceAuth(`recover?${query}`, {
                body: { email },
            })
        }
    updatePassword: AppAuthServiceInterface['updatePassword'] = async (
        password,
    ) => {
        await this.auth.updateUser({ password })
    }

    updateEmail: AppAuthServiceInterface['updateEmail'] = async (email) => {
        await this.auth.updateUser({ email })
    }

    convertAnonymousUserWithEmailAndPassword: AppAuthServiceInterface['convertAnonymousUserWithEmailAndPassword'] =
        async (email, password, context) => {
            const user = await this.auth.updateUser({
                email,
                password,
                data: context?.clientTimeZone
                    ? { memex_client_time_zone: context.clientTimeZone }
                    : undefined,
            })
            // Claiming a guest keeps its UUID and reissues its data claims.
            const refreshed = await this.auth.refreshSession()
            if (refreshed.user.id !== user.id) {
                throw new Error(
                    'Sign in to finish claiming your guest account.',
                )
            }
            return {
                ...toAuthUser(refreshed.user)!,
                accessToken: refreshed.access_token,
            }
        }

    signOut: AppAuthServiceInterface['signOut'] = () => this.auth.signOut()

    getCurrentSessionId: AppAuthServiceInterface['getCurrentSessionId'] =
        async () => {
            const session = await this.getCurrentSession()
            return session ? accessTokenSessionId(session.accessToken) : null
        }

    linkExtensionSession: AppAuthServiceInterface['linkExtensionSession'] =
        async () => {
            const session = await this.getCurrentSession()
            if (!session) throw new Error('Sign in to link this browser.')
            await this.requestInstanceAuth(EXTENSION_SESSION_LINK_PATH, {
                method: 'POST',
                accessToken: session.accessToken,
                includeCookies: true,
            })
        }

    restoreLinkedExtensionSession: AppAuthServiceInterface['restoreLinkedExtensionSession'] =
        async () => {
            let result: unknown
            try {
                result = await this.requestInstanceAuth(
                    EXTENSION_SESSION_LINK_SESSION_PATH,
                    { method: 'POST', includeCookies: true },
                )
            } catch (error) {
                if (
                    error instanceof InstanceAuthRequestError &&
                    error.code === EXTENSION_SESSION_LINK_MISSING_CODE
                )
                    return null
                throw error
            }
            return installInstanceSession(this.auth, result)
        }

    unlinkExtensionSession: AppAuthServiceInterface['unlinkExtensionSession'] =
        async () => {
            await this.requestInstanceAuth(EXTENSION_SESSION_LINK_PATH, {
                method: 'DELETE',
                includeCookies: true,
            })
        }

    private async authorizePath(
        path: string,
        providerId: OAuthProviderId,
        options: Parameters<AppAuthServiceInterface['signInWithOAuth']>[1],
        skipRedirect: boolean | undefined,
    ): Promise<string> {
        const redirectTo = await this.auth.startBrowserSignIn(
            withSkipGoogleYoutubeAutoImportParam(
                options?.redirectTo?.trim() ||
                    resolveMemexPublicEndpoints(this.deps.getApiUrl()).authUrl,
                options?.skipGoogleYoutubeAutoImport,
            ),
        )
        const query = [
            `provider=${encodeURIComponent(providerForRequest(providerId))}`,
            `redirect_to=${encodeURIComponent(redirectTo)}`,
        ]
        if (options?.scopes)
            query.push(`scopes=${encodeURIComponent(options.scopes)}`)
        if (options?.queryParams)
            query.push(new URLSearchParams(options.queryParams).toString())
        if (skipRedirect) query.push('skip_http_redirect=true')
        return `${path}?${query.join('&')}`
    }

    signInWithOAuth: AppAuthServiceInterface['signInWithOAuth'] = async (
        providerId,
        options,
    ) => {
        const path = await this.authorizePath(
            'authorize',
            providerId,
            options,
            options?.skipBrowserRedirect,
        )
        const url = this.requestInstanceAuth.url(path)
        if (options?.skipBrowserRedirect) return { url }
        if (typeof window !== 'undefined') window.location.assign(url)
    }

    linkOAuthIdentity: AppAuthServiceInterface['linkOAuthIdentity'] = async (
        providerId,
        options,
    ) => {
        const session = await this.getCurrentSession()
        const result = await this.requestInstanceAuth(
            await this.authorizePath(
                'user/identities/authorize',
                providerId,
                options,
                true,
            ),
            { accessToken: session?.accessToken, legacyClientHeaders: true },
        )
        if (!isResponseObject(result) || typeof result.url !== 'string') {
            throw new Error('The auth server returned no identity linking URL.')
        }
        if (options?.skipBrowserRedirect) return { url: result.url }
        if (typeof window !== 'undefined') window.location.assign(result.url)
    }

    completeOAuthFromCallbackUrl: AppAuthServiceInterface['completeOAuthFromCallbackUrl'] =
        async (callbackUrl) => {
            const session = await completeOAuthCallback({
                callbackUrl,
                adapter: {
                    exchangeCodeForSession: async (code) => {
                        await this.auth.exchangeCodeForSession(code)
                        return { error: null }
                    },
                    setSession: async (tokens) => {
                        await this.auth.restoreSession(tokens)
                        return { error: null }
                    },
                    getSession: async () => ({
                        data: {
                            session: await withAuthTimeout(
                                this.auth.getSession(),
                                'OAuth session lookup',
                            ),
                        },
                        error: null,
                    }),
                },
            })
            return {
                ...toAuthSessionPayload(session),
                providerId: normalizeOAuthProviderId(
                    session.user.app_metadata?.provider,
                ),
            } satisfies CompletedOAuthSessionPayload
        }
    exchangeOAuthCodeForSession: AppAuthServiceInterface['exchangeOAuthCodeForSession'] =
        async (code) =>
            toAuthSessionPayload(await this.auth.exchangeCodeForSession(code))

    restoreSession: AppAuthServiceInterface['restoreSession'] = async (
        session,
    ) => toAuthSessionPayload(await this.installSession(session))

    signInAnonymously: AppAuthServiceInterface['signInAnonymously'] = async (
        options,
    ) => {
        const { user } = await this.auth.signIn(
            'signup',
            {
                data: {
                    ...options?.userMetadata,
                    email: buildAnonymousSignupMetadataEmail(),
                },
                gotrue_meta_security: {},
            },
            true,
        )
        return toAuthUser(user)!
    }

    deleteCurrentUser: AppAuthServiceInterface['deleteCurrentUser'] = () =>
        this.signOut()

    refreshIdToken: AppAuthServiceInterface['refreshIdToken'] = async () => {
        const session = await this.getCurrentSession()
        if (!session) throw new Error('No user logged in')
        return session
    }

    refreshAccessToken: AppAuthServiceInterface['refreshAccessToken'] =
        async () => (await this.auth.refreshSession()).access_token

    private installSession(session: AuthSessionPayload) {
        return this.auth.restoreSession({
            access_token: session.accessToken,
            refresh_token: session.refreshToken,
        })
    }

    loginWithCustomToken: AppAuthServiceInterface['loginWithCustomToken'] =
        async (session) => {
            const installed = await this.installSession(session)
            return {
                ...toAuthUser(installed.user)!,
                accessToken: installed.access_token,
            }
        }

    async setPersistence(
        persistence: 'local' | 'session' | 'memory',
    ): Promise<void> {
        // The client uses the storage configured when it was created.
    }
}
