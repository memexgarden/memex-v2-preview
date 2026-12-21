import { isResponseObject } from '@app/common/utils/response-object'
import type { AuthSessionStorage } from '../storage/types'
import type {
    MemexAuthSession,
    MemexAuthTokens,
    MemexAuthUser,
} from './memex-auth-payload'
import {
    createInstanceAuthRequest,
    InstanceAuthRequestError,
    readSecondFactorChallenge,
} from './instance-api'
import { OAuthTwoFactorRequired, parseOAuthCallbackUrl } from './oauth-callback'

const REFRESH_MARGIN_MS = 90_000
const REFRESH_INTERVAL_MS = 30_000
// Give up waiting for the cross-tab auth lock after 10 s.
const LOCK_ACQUIRE_TIMEOUT_MS = 10_000
// The return URL of a browser sign-in names the request this browser stored.
const BROWSER_SIGN_IN_PARAM = 'memex_sign_in'
// As long as the auth server keeps the sign-in's state.
const BROWSER_SIGN_IN_TTL_MS = 600_000

type Listener = (session: MemexAuthSession | null) => void | Promise<void>
type Options = {
    request: ReturnType<typeof createInstanceAuthRequest>
    storageKey: string
    storage: AuthSessionStorage
    detectSessionInUrl: boolean
    lock?: LockManager
    observeStorage: (listener: () => void) => () => void
    reportError: (error: unknown, context: string) => void
}

const clients = new WeakMap<object, MemexAuthClient>()

export function attachMemexAuthClient(
    dataClient: object,
    auth: MemexAuthClient,
) {
    clients.set(dataClient, auth)
}

export function authForDataClient(dataClient: object): MemexAuthClient {
    const auth = clients.get(dataClient)
    if (!auth)
        throw new Error('This data client has no Memex auth session store.')
    return auth
}

function isAuthUser(value: unknown): value is MemexAuthUser {
    return isResponseObject(value) && typeof value.id === 'string' && !!value.id
}

function readUser(value: unknown): MemexAuthUser {
    const user = isResponseObject(value) && 'user' in value ? value.user : value
    if (!isAuthUser(user)) {
        throw new Error('The auth server returned an invalid user.')
    }
    return user
}

function readSession(value: unknown): MemexAuthSession {
    if (
        !isResponseObject(value) ||
        typeof value.access_token !== 'string' ||
        !value.access_token ||
        typeof value.refresh_token !== 'string' ||
        !value.refresh_token ||
        typeof value.expires_at !== 'number' ||
        !Number.isFinite(value.expires_at) ||
        typeof value.expires_in !== 'number' ||
        !Number.isFinite(value.expires_in) ||
        typeof value.token_type !== 'string' ||
        !isAuthUser(value.user)
    ) {
        throw new Error('Invalid Memex auth session.')
    }
    return {
        ...value,
        access_token: value.access_token,
        refresh_token: value.refresh_token,
        expires_at: value.expires_at,
        expires_in: value.expires_in,
        token_type: value.token_type,
        user: value.user,
    }
}

function isMissingSession(error: unknown): boolean {
    return (
        error instanceof InstanceAuthRequestError &&
        error.code === 'session_not_found'
    )
}

function accessTokenClaims(token: string): unknown {
    const [, payload] = token.split('.')
    if (!payload) throw new Error('Invalid Memex access token.')
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
}

function accessTokenExpiry(token: string): number {
    const claims = accessTokenClaims(token)
    return isResponseObject(claims) && typeof claims.exp === 'number'
        ? claims.exp
        : 0
}

/** The Memex Auth session that issued an access token. */
export function accessTokenSessionId(token: string): string {
    const claims = accessTokenClaims(token)
    if (
        !isResponseObject(claims) ||
        typeof claims.session_id !== 'string' ||
        !claims.session_id
    ) {
        throw new Error('The Memex access token names no session.')
    }
    return claims.session_id
}

export class MemexAuthClient {
    private readonly listeners = new Set<Listener>()
    private queue: Promise<unknown> = Promise.resolve()
    private refreshTimer?: ReturnType<typeof setTimeout>
    private stopObservingStorage?: () => void
    private handledCallback = false
    private lastRead?: string | null

    constructor(private readonly options: Options) {}

    private run<T>(operation: () => Promise<T>): Promise<T> {
        const runWhileSelected = () => {
            this.options.request.ensureSelected()
            return operation()
        }
        const result = this.queue.then(async () => {
            if (this.options.lock) {
                const result = await this.options.lock.request(
                    `lock:${this.options.storageKey}`,
                    { signal: AbortSignal.timeout(LOCK_ACQUIRE_TIMEOUT_MS) },
                    runWhileSelected,
                )
                return result
            }
            return runWhileSelected()
        })
        // A rejected operation reaches its caller and does not hold the queue.
        this.queue = result.then(
            () => undefined,
            () => undefined,
        )
        return result
    }

    private notify(session: MemexAuthSession | null): void {
        for (const listener of this.listeners) {
            void Promise.resolve()
                .then(() => listener(session))
                .catch((error) => {
                    this.options.reportError(error, 'auth session listener')
                })
        }
    }

    private scheduleRefresh(session: MemexAuthSession | null): void {
        if (!session) {
            clearTimeout(this.refreshTimer)
            return
        }
        this.scheduleSessionRead(
            Math.max(
                REFRESH_INTERVAL_MS,
                session.expires_at * 1000 - Date.now() - REFRESH_MARGIN_MS + 1,
            ),
        )
    }

    private scheduleSessionRead(delayMs: number): void {
        clearTimeout(this.refreshTimer)
        if (
            !this.listeners.size ||
            (typeof document !== 'undefined' && document.hidden)
        ) {
            return
        }
        this.refreshTimer = setTimeout(() => {
            void this.getSession().catch((error) => {
                this.options.reportError(
                    error,
                    'scheduled auth session refresh',
                )
                this.scheduleSessionRead(REFRESH_INTERVAL_MS)
            })
        }, delayMs)
    }

    private async publish(session: MemexAuthSession | null): Promise<void> {
        this.options.request.ensureSelected()
        const { storage, storageKey } = this.options
        const serialized = session ? JSON.stringify(session) : null
        await storage.removeItem(`${storageKey}-code-verifier`)
        if (serialized === null) await storage.removeItem(storageKey)
        else await storage.setItem(storageKey, serialized)
        this.lastRead = serialized
        this.scheduleRefresh(session)
        this.notify(session)
    }

    private async readStoredSession(): Promise<MemexAuthSession | null> {
        const value = await this.options.storage.getItem(
            this.options.storageKey,
        )
        const session = value === null ? null : readSession(JSON.parse(value))
        if (this.lastRead !== undefined && value !== this.lastRead) {
            this.notify(session)
        }
        this.lastRead = value
        return session
    }

    private async loadSession(): Promise<MemexAuthSession | null> {
        const stored = await this.readStoredSession()
        if (!this.handledCallback) {
            this.handledCallback = true
            const callback = await this.readBrowserCallback(stored)
            if (callback) return callback
        }
        if (
            stored &&
            stored.expires_at * 1000 - Date.now() <= REFRESH_MARGIN_MS
        ) {
            try {
                return await this.refresh(stored.refresh_token)
            } catch (error) {
                if (!isMissingSession(error)) throw error
                return null
            }
        }
        this.scheduleRefresh(stored)
        return stored
    }

    private get browserSignInKey(): string {
        return `${this.options.storageKey}-browser-sign-in`
    }

    /**
     * Stores a sign-in this browser starts and returns its return URL, which
     * names it. Only a callback to that URL can install a session.
     */
    async startBrowserSignIn(returnUrl: string): Promise<string> {
        const id = Array.from(
            crypto.getRandomValues(new Uint8Array(32)),
            (byte) => byte.toString(16).padStart(2, '0'),
        ).join('')
        await this.options.storage.setItem(
            this.browserSignInKey,
            JSON.stringify({
                id,
                expiresAt: Date.now() + BROWSER_SIGN_IN_TTL_MS,
            }),
        )
        const url = new URL(returnUrl)
        url.searchParams.set(BROWSER_SIGN_IN_PARAM, id)
        return url.href
    }

    /** Whether a callback names the pending sign-in; each is used once. */
    private async takeBrowserSignIn(id: string | null): Promise<boolean> {
        const value = await this.options.storage.getItem(this.browserSignInKey)
        const pending: unknown = value === null ? null : JSON.parse(value)
        if (
            !isResponseObject(pending) ||
            typeof pending.id !== 'string' ||
            typeof pending.expiresAt !== 'number'
        ) {
            return false
        }
        const expired = pending.expiresAt <= Date.now()
        if (!expired && pending.id !== id) return false
        await this.options.storage.removeItem(this.browserSignInKey)
        return !expired
    }

    private async readBrowserCallback(stored: MemexAuthSession | null) {
        if (!this.options.detectSessionInUrl || typeof window === 'undefined') {
            return null
        }
        const callbackUrl = new URL(window.location.href)
        const callback = parseOAuthCallbackUrl(callbackUrl.href)
        const fragment = new URLSearchParams(callbackUrl.hash.slice(1))
        if (
            !callback.accessToken ||
            !callback.refreshToken ||
            !fragment.get('expires_in') ||
            !fragment.get('token_type')
        ) {
            return null
        }
        const requestId = callbackUrl.searchParams.get(BROWSER_SIGN_IN_PARAM)
        // The tokens leave the URL whether or not they are accepted.
        callbackUrl.hash = ''
        callbackUrl.searchParams.delete(BROWSER_SIGN_IN_PARAM)
        window.history.replaceState(window.history.state, '', callbackUrl)
        // Any site can link or frame this page with the tokens of an account
        // it controls. Only a top-level page that started the sign-in takes them.
        if (
            window.top !== window.self ||
            !(await this.takeBrowserSignIn(requestId))
        ) {
            this.options.reportError(
                new Error(
                    'Ignored a sign-in callback this browser did not start.',
                ),
                'auth callback',
            )
            return null
        }
        return stored?.access_token === callback.accessToken
            ? stored
            : this.restore({
                  access_token: callback.accessToken,
                  refresh_token: callback.refreshToken,
                  provider_token: fragment.get('provider_token'),
                  provider_refresh_token: fragment.get(
                      'provider_refresh_token',
                  ),
              })
    }

    getSession(): Promise<MemexAuthSession | null> {
        return this.run(() => this.loadSession())
    }

    subscribe(listener: Listener): () => void {
        let notified = false
        const listenerWithInitial: Listener = (session) => {
            if (!this.listeners.has(listenerWithInitial)) return
            notified = true
            return listener(session)
        }
        this.listeners.add(listenerWithInitial)
        if (!this.stopObservingStorage) {
            const read = () => {
                void this.getSession().catch((error) =>
                    this.options.reportError(error, 'auth session change'),
                )
            }
            const stopObservingStorage = this.options.observeStorage(read)
            documentIfAvailable()?.addEventListener('visibilitychange', read)
            this.stopObservingStorage = () => {
                stopObservingStorage()
                documentIfAvailable()?.removeEventListener(
                    'visibilitychange',
                    read,
                )
            }
        }

        void this.getSession()
            .catch((error) => {
                this.options.reportError(error, 'initial auth session')
                this.scheduleSessionRead(REFRESH_INTERVAL_MS)
                // The initial event carries no session when the read
                // failed.
                return null
            })
            .then((session) => {
                if (!notified) return listenerWithInitial(session)
            })
            .catch((error) =>
                this.options.reportError(error, 'auth session listener'),
            )

        return () => {
            this.listeners.delete(listenerWithInitial)
            if (!this.listeners.size) {
                this.stopObservingStorage?.()
                this.stopObservingStorage = undefined
                clearTimeout(this.refreshTimer)
            }
        }
    }

    private async refresh(refreshToken: string) {
        try {
            const result = await this.options.request(
                'token?grant_type=refresh_token',
                {
                    body: { refresh_token: refreshToken },
                    legacyClientHeaders: true,
                },
            )
            const session = readSession(result)
            await this.publish(session)
            return session
        } catch (error) {
            if (isMissingSession(error)) {
                const stored = await this.readStoredSession()
                if (stored?.refresh_token === refreshToken)
                    await this.publish(null)
            }
            throw error
        }
    }

    refreshSession(): Promise<MemexAuthSession> {
        return this.run(async () => {
            const session = await this.readStoredSession()
            if (!session) throw new Error('No user logged in')
            return this.refresh(session.refresh_token)
        })
    }

    async getUser(accessToken: string): Promise<MemexAuthUser> {
        return readUser(
            await this.options.request('user', {
                accessToken,
                legacyClientHeaders: true,
            }),
        )
    }

    private async restore(tokens: MemexAuthTokens): Promise<MemexAuthSession> {
        if (!tokens.access_token || !tokens.refresh_token)
            throw new Error('Missing auth session tokens.')
        const expiresAt = accessTokenExpiry(tokens.access_token)
        const expiresIn = expiresAt - Date.now() / 1000
        if (expiresIn <= 0) return this.refresh(tokens.refresh_token)
        const session = {
            ...tokens,
            token_type: 'bearer',
            expires_at: expiresAt,
            expires_in: expiresIn,
            user: await this.getUser(tokens.access_token),
        }
        await this.publish(session)
        return session
    }

    restoreSession(tokens: MemexAuthTokens): Promise<MemexAuthSession> {
        return this.run(async () => {
            const session = await this.restore(tokens)
            this.handledCallback = true
            return session
        })
    }

    signIn(path: string, body: object, requireSession: boolean) {
        return this.run(async () => {
            const result = await this.options.request(path, {
                body,
                legacyClientHeaders: true,
            })
            if (
                !requireSession &&
                isResponseObject(result) &&
                !('access_token' in result)
            ) {
                return { user: readUser(result), session: null }
            }
            const session = readSession(result)
            await this.publish(session)
            return { user: session.user, session }
        })
    }

    exchangeCodeForSession(code: string): Promise<MemexAuthSession> {
        return this.run(async () => {
            const { storage, storageKey } = this.options
            const verifierKey = `${storageKey}-code-verifier`
            const stored = await storage.getItem(verifierKey)
            // A code redeems only with the verifier of a sign-in started here.
            if (stored === null)
                throw new Error('This browser did not start the sign-in.')
            const verifier: unknown = JSON.parse(stored)
            if (typeof verifier !== 'string')
                throw new Error('Invalid OAuth code verifier.')
            const [codeVerifier] = verifier.split('/')
            const result = await this.options
                .request('token?grant_type=pkce', {
                    body: { auth_code: code, code_verifier: codeVerifier },
                    legacyClientHeaders: true,
                    allowSecondFactor: true,
                })
                .finally(() => storage.removeItem(verifierKey))
            const challenge = readSecondFactorChallenge(result)
            if (challenge) throw new OAuthTwoFactorRequired(challenge.challenge)
            const session = readSession(result)
            await this.publish(session)
            this.handledCallback = true
            return session
        })
    }

    updateUser(attributes: object): Promise<MemexAuthUser> {
        return this.run(async () => {
            const session = await this.loadSession()
            if (!session) throw new Error('No user logged in')
            const user = readUser(
                await this.options.request('user', {
                    method: 'PUT',
                    accessToken: session.access_token,
                    body: {
                        ...attributes,
                        code_challenge: null,
                        code_challenge_method: null,
                    },
                    legacyClientHeaders: true,
                }),
            )
            await this.publish({ ...session, user })
            return user
        })
    }

    private async endSession(session: MemexAuthSession | null): Promise<void> {
        if (session) {
            try {
                await this.options.request('logout?scope=local', {
                    method: 'POST',
                    accessToken: session.access_token,
                    legacyClientHeaders: true,
                })
            } catch (error) {
                // A missing or already-revoked server session can be removed locally.
                if (
                    !(error instanceof InstanceAuthRequestError) ||
                    ![401, 403, 404].includes(error.status)
                )
                    throw error
            }
        }
        await this.publish(null)
    }

    signOut(): Promise<void> {
        return this.run(async () => this.endSession(await this.loadSession()))
    }

    handleRejectedSession(accessToken: string): Promise<void> {
        return this.run(async () => {
            const current = await this.readStoredSession()
            if (current?.access_token !== accessToken) return
            // An eligible pre-cutover guest token is an exchange credential.
            if (current.user.is_anonymous)
                await this.refresh(current.refresh_token)
            else await this.endSession(current)
        })
    }
}

function documentIfAvailable(): Document | undefined {
    return typeof document === 'undefined' ? undefined : document
}
