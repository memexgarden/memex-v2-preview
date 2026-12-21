export type OffscreenOAuthRuntimeConfig = {
    authOrigin: string
    publishableKey: string
    provider: string
    scopes: string
    /** The extension origins that may receive the result. */
    parentOrigins: string[]
}

type OffscreenOAuthSession = {
    access_token: string
    refresh_token: string
    expires_at?: number
    token_type?: string
    provider_token?: string
    provider_refresh_token?: string
}

export class OffscreenOAuthService {
    constructor(
        private readonly authOrigin: string,
        private readonly publishableKey: string,
        private readonly runtimeWindow: Window,
    ) {}

    async getSession(): Promise<OffscreenOAuthSession | null> {
        const params = new URLSearchParams(
            this.runtimeWindow.location.hash.slice(1),
        )
        const failure = params.get('error_description') ?? params.get('error')
        if (failure) throw new Error(failure)
        const accessToken = params.get('access_token')
        const refreshToken = params.get('refresh_token')
        if (!accessToken || !refreshToken) return null
        // Any page can frame this one with the tokens of an account it
        // controls. Only the return of the sign-in this frame started counts.
        const callbackUrl = new URL(this.runtimeWindow.location.href)
        const requestId = callbackUrl.searchParams.get('memex_sign_in')
        callbackUrl.hash = ''
        callbackUrl.searchParams.delete('memex_sign_in')
        this.runtimeWindow.history.replaceState(null, '', callbackUrl.href)
        const storageKey = 'memex-offscreen-oauth-sign-in'
        const pending = JSON.parse(
            this.runtimeWindow.sessionStorage.getItem(storageKey) ?? 'null',
        ) as { id?: unknown; expiresAt?: unknown } | null
        this.runtimeWindow.sessionStorage.removeItem(storageKey)
        if (
            !requestId ||
            pending?.id !== requestId ||
            typeof pending.expiresAt !== 'number' ||
            pending.expiresAt <= Date.now()
        ) {
            throw new Error('This sign-in was not started here.')
        }

        const response = await this.runtimeWindow.fetch(
            new URL('/api/v1/auth/user', this.authOrigin),
            {
                headers: {
                    'x-memex-key': this.publishableKey,
                    authorization: `Bearer ${accessToken}`,
                },
                cache: 'no-store',
                redirect: 'error',
            },
        )
        if (!response.ok) throw new Error('The sign-in session is invalid')

        const expiresAt = Number(params.get('expires_at'))
        return {
            access_token: accessToken,
            refresh_token: refreshToken,
            expires_at:
                Number.isFinite(expiresAt) && expiresAt > 0
                    ? expiresAt
                    : undefined,
            token_type: params.get('token_type') ?? undefined,
            provider_token: params.get('provider_token') ?? undefined,
            provider_refresh_token:
                params.get('provider_refresh_token') ?? undefined,
        }
    }

    signIn(params: {
        provider: string
        scopes: string
        redirectTo: string
    }): void {
        const id = Array.from(
            this.runtimeWindow.crypto.getRandomValues(new Uint8Array(32)),
            (byte) => byte.toString(16).padStart(2, '0'),
        ).join('')
        // As long as the auth server keeps the sign-in's state.
        this.runtimeWindow.sessionStorage.setItem(
            'memex-offscreen-oauth-sign-in',
            JSON.stringify({ id, expiresAt: Date.now() + 600_000 }),
        )
        const redirectTo = new URL(params.redirectTo)
        redirectTo.hash = ''
        redirectTo.searchParams.set('memex_sign_in', id)
        const authorize = new URL('/api/v1/auth/authorize', this.authOrigin)
        authorize.searchParams.set('provider', params.provider)
        authorize.searchParams.set('redirect_to', redirectTo.href)
        if (params.scopes) authorize.searchParams.set('scopes', params.scopes)
        this.runtimeWindow.location.assign(authorize.href)
    }
}

export class OffscreenOAuthRelayService {
    constructor(
        private readonly runtimeWindow: Window,
        private readonly parentOrigins: string[],
    ) {}

    /** Posts only to the extension origins; any other parent gets nothing. */
    send(payload: unknown): void {
        for (const origin of this.parentOrigins) {
            try {
                this.runtimeWindow.parent.postMessage(payload, origin)
            } catch (error) {
                console.error('Error sending message:', error)
            }
        }
    }
}

export class OffscreenOAuthLogic {
    constructor(
        private readonly config: OffscreenOAuthRuntimeConfig,
        private readonly auth: OffscreenOAuthService,
        private readonly relay: OffscreenOAuthRelayService,
        private readonly redirectTo: string,
    ) {}

    async run(): Promise<void> {
        const { provider } = this.config
        if (!this.config.authOrigin || !this.config.publishableKey) {
            this.sendError('Missing Memex authentication configuration')
            return
        }
        if (
            !provider ||
            !['google', 'twitter', 'facebook', 'github'].includes(provider)
        ) {
            this.sendError('Invalid or missing provider parameter')
            return
        }

        try {
            const existingSession = await this.auth.getSession()
            if (existingSession) {
                this.sendResult(existingSession)
                return
            }

            this.auth.signIn({
                provider: provider === 'twitter' ? 'x' : provider,
                scopes: this.config.scopes,
                redirectTo: this.redirectTo,
            })
        } catch (error) {
            console.error('OAuth error in iframe:', error)
            const details =
                error && typeof error === 'object'
                    ? (error as { code?: unknown; message?: unknown })
                    : {}
            this.relay.send({
                type: 'MEMEX_OFFSCREEN_OAUTH_ERROR',
                provider,
                error: {
                    code: details.code ?? null,
                    message:
                        typeof details.message === 'string'
                            ? details.message
                            : 'OAuth sign-in failed',
                },
            })
        }
    }

    private sendResult(session: OffscreenOAuthSession): void {
        this.relay.send({
            type: 'MEMEX_OFFSCREEN_OAUTH_RESULT',
            provider: this.config.provider,
            credential: {
                accessToken: session.access_token,
                refreshToken: session.refresh_token,
                expiresAt: session.expires_at ?? null,
                tokenType: session.token_type ?? null,
                providerToken: session.provider_token ?? null,
                providerRefreshToken: session.provider_refresh_token ?? null,
            },
        })
    }

    private sendError(message: string): void {
        this.relay.send({
            type: 'MEMEX_OFFSCREEN_OAUTH_ERROR',
            provider: this.config.provider || 'unknown',
            error: { message },
        })
    }
}

function serializeRuntimeClass(runtimeClass: { toString(): string }): string {
    return runtimeClass
        .toString()
        .replace(/static\s*\{\s*__name\(this,\s*["'][^"']+["']\)\s*;?\s*\}/, '')
}

export function buildOffscreenOAuthRuntimeSource(
    config: OffscreenOAuthRuntimeConfig,
): string {
    return `
      const config = ${JSON.stringify(config).replace(/</g, '\\u003c')}
      const auth = new (${serializeRuntimeClass(OffscreenOAuthService)})(config.authOrigin, config.publishableKey, window)
      const relay = new (${serializeRuntimeClass(OffscreenOAuthRelayService)})(window, config.parentOrigins)
      const logic = new (${serializeRuntimeClass(OffscreenOAuthLogic)})(config, auth, relay, window.location.href)
      await logic.run()
    `
}
