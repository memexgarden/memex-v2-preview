export interface OAuthCallbackSessionResult<TSession> {
    data: { session: TSession | null }
    error: Error | null
}

export interface OAuthCallbackMutationResult {
    error: Error | null
}

export interface OAuthCallbackAdapter<TSession> {
    exchangeCodeForSession(code: string): Promise<OAuthCallbackMutationResult>
    setSession(tokens: {
        access_token: string
        refresh_token: string
    }): Promise<OAuthCallbackMutationResult>
    getSession(): Promise<OAuthCallbackSessionResult<TSession>>
}

export interface ParsedOAuthCallback {
    code: string | null
    accessToken: string | null
    refreshToken: string | null
    error: string | null
}

export class OAuthTwoFactorRequired extends Error {
    #challenge: string
    constructor(challenge: string) {
        super('Two-factor verification required')
        this.name = 'OAuthTwoFactorRequired'
        this.#challenge = challenge
    }
    get challenge(): string {
        return this.#challenge
    }
}

export function getOAuthTwoFactorChallenge(hash: string): string | null {
    const params = new URLSearchParams(hash.replace(/^#/, ''))
    return params.get('mfa_required') === '1' ? params.get('challenge') : null
}

export function parseOAuthCallbackUrl(
    callbackUrl: string,
): ParsedOAuthCallback {
    const callback = new URL(callbackUrl)
    const queryParams = callback.searchParams
    const hashParams = new URLSearchParams(callback.hash.replace(/^#/, ''))

    return {
        code: queryParams.get('code'),
        accessToken: hashParams.get('access_token'),
        refreshToken: hashParams.get('refresh_token'),
        error:
            queryParams.get('error_description') ||
            queryParams.get('error') ||
            hashParams.get('error_description') ||
            hashParams.get('error'),
    }
}

/**
 * Completes the protocol-level OAuth callback exactly once and returns only
 * after the resulting session is observable through the auth adapter.
 */
export async function completeOAuthCallback<TSession>(params: {
    callbackUrl: string
    adapter: OAuthCallbackAdapter<TSession>
}): Promise<TSession> {
    const fragment = new URL(params.callbackUrl).hash
    const challenge = getOAuthTwoFactorChallenge(fragment)
    if (challenge) throw new OAuthTwoFactorRequired(challenge)
    const callback = parseOAuthCallbackUrl(params.callbackUrl)

    if (callback.code) {
        const { error } = await params.adapter.exchangeCodeForSession(
            callback.code,
        )
        if (error) throw error
    } else if (callback.accessToken && callback.refreshToken) {
        const { error } = await params.adapter.setSession({
            access_token: callback.accessToken,
            refresh_token: callback.refreshToken,
        })
        if (error) throw error
    } else {
        throw new Error(callback.error ?? 'Missing OAuth callback parameters')
    }

    const { data, error } = await params.adapter.getSession()
    if (error || !data.session) {
        throw error ?? new Error('No OAuth session after callback')
    }
    // setSession reconstructs a data session and drops the provider grants
    // used immediately after login by the X and YouTube integrations.
    if (callback.accessToken && typeof data.session === 'object') {
        const provider = new URLSearchParams(fragment.slice(1))
        const providerToken = provider.get('provider_token')
        const refreshToken = provider.get('provider_refresh_token')
        if (providerToken || refreshToken) {
            return {
                ...data.session,
                ...(providerToken && { provider_token: providerToken }),
                ...(refreshToken && { provider_refresh_token: refreshToken }),
            }
        }
    }
    return data.session
}
