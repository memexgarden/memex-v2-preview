import AsyncStorage from '@react-native-async-storage/async-storage'
import {
    getOAuthTwoFactorChallenge,
    OAuthTwoFactorRequired,
    parseOAuthCallbackUrl,
    toAuthSessionPayload,
} from '@app/common/features/auth'
import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import { calculateSha256Base64 } from '../../../utils/sha256'
import type { NativeOAuthProvider, NativeOAuthServiceInterface } from './types'

type GoogleSigninApi =
    (typeof import('@react-native-google-signin/google-signin'))['GoogleSignin']

export type NativeOAuthPlatform = 'ios' | 'android'

export interface NativeOAuthServiceDependencies {
    platform: NativeOAuthPlatform
    apiUrl: string
    publishableKey: string
    googleWebClientId: string
    googleIosClientId: string
    isExpoGo: boolean
    loadGoogleSignin?(): Promise<GoogleSigninApi>
}

function logNativeMobileOAuth(
    _message: string,
    _details?: Record<string, unknown>,
) {
    return
}

export class NativeOAuthService implements NativeOAuthServiceInterface {
    private googleSigninPromise: Promise<GoogleSigninApi> | null = null
    private googleConfigKey: string | null = null

    constructor(private readonly deps: NativeOAuthServiceDependencies) {}

    async signInWithGoogle(): Promise<AuthSessionPayload> {
        if (this.deps.isExpoGo) {
            throw new Error(
                'Google sign-in requires a development build or production app. Expo Go is not supported.',
            )
        }

        const googleSignin = await this.getGoogleSignin()
        this.configureGoogleSignin(googleSignin)

        if (this.deps.platform === 'android') {
            await googleSignin.hasPlayServices({
                showPlayServicesUpdateDialog: true,
            })
        }

        try {
            await googleSignin.signOut()
        } catch (error) {
            logNativeMobileOAuth('native-google-sign-in:sign-out-skipped', {
                error: error instanceof Error ? error.message : String(error),
            })
        }

        const signInResult = await googleSignin.signIn()
        if (signInResult.type !== 'success') {
            throw new Error('OAuth login cancelled')
        }

        const idToken = signInResult.data.idToken
        if (!idToken) {
            throw new Error('Native Google sign-in did not return an ID token')
        }

        return this.exchange('id_token', {
            provider: 'google',
            id_token: idToken,
        })
    }

    async requestAuthorizeUrl(params: {
        provider: NativeOAuthProvider
        callbackUrl: string
        scopes?: string
        linkAccessToken?: string
    }): Promise<string> {
        const callback = new URL(params.callbackUrl)
        const requestId = globalThis.expo.uuidv4()
        const verifier = Array.from({ length: 3 }, () =>
            globalThis.expo.uuidv4().replace(/-/g, ''),
        ).join('')
        callback.searchParams.set('memex_native_oauth', requestId)
        callback.searchParams.set('memex_native_provider', params.provider)
        const authorize = new URL(
            params.linkAccessToken
                ? '/api/v1/auth/user/identities/authorize'
                : '/api/v1/auth/authorize',
            this.deps.apiUrl,
        )
        authorize.searchParams.set(
            'provider',
            params.provider === 'twitter' ? 'x' : params.provider,
        )
        authorize.searchParams.set('redirect_to', callback.href)
        if (params.scopes) authorize.searchParams.set('scopes', params.scopes)
        authorize.searchParams.set('code_challenge_method', 'S256')
        const challenge = calculateSha256Base64(verifier)
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '')
        authorize.searchParams.set('code_challenge', challenge)
        // One pending request per instance. Starting again replaces an abandoned
        // login, and a return from an older login cannot consume the new proof.
        await AsyncStorage.setItem(
            this.proofKey,
            JSON.stringify({
                requestId,
                verifier,
                provider: params.provider,
                callback: callback.href.split('?')[0],
                expiresAt: Date.now() + 10 * 60 * 1000,
            }),
        )
        if (params.linkAccessToken) {
            authorize.searchParams.set('skip_http_redirect', 'true')
            const response = await fetch(authorize.href, {
                headers: {
                    'x-memex-key': this.deps.publishableKey,
                    authorization: 'Bearer ' + params.linkAccessToken,
                },
                redirect: 'error',
            })
            const result = await response.json()
            if (!response.ok || typeof result.url !== 'string') {
                throw new Error(
                    'Could not link this provider to your current account.',
                )
            }
            return result.url
        }
        return authorize.href
    }

    /**
     * Completes a sign-in the app started itself. Every callback, with a code
     * or with tokens, must name the pending request this app stored (and not
     * expired), so a callback someone else crafted cannot sign the app in.
     */
    async completeFromCallbackUrl(
        callbackUrl: string,
    ): Promise<AuthSessionPayload> {
        const callback = new URL(callbackUrl)
        const raw = await AsyncStorage.getItem(this.proofKey)
        const proof = raw && JSON.parse(raw)
        if (
            !proof ||
            proof.expiresAt <= Date.now() ||
            proof.requestId !==
                callback.searchParams.get('memex_native_oauth') ||
            proof.provider !==
                callback.searchParams.get('memex_native_provider') ||
            proof.callback !== callback.href.split('?')[0]
        ) {
            throw new Error(
                'The sign-in request has expired. Please sign in again.',
            )
        }
        const challenge = getOAuthTwoFactorChallenge(callback.hash)
        if (challenge) throw new OAuthTwoFactorRequired(challenge)
        const {
            code,
            accessToken,
            refreshToken,
            error: callbackError,
        } = parseOAuthCallbackUrl(callbackUrl)
        if (callbackError) throw new Error(callbackError)
        await AsyncStorage.removeItem(this.proofKey)
        if (code) {
            return this.exchange('pkce', {
                auth_code: code,
                code_verifier: proof.verifier,
            })
        }
        if (!accessToken || !refreshToken) {
            throw new Error('Missing OAuth callback parameters')
        }
        const session = await this.exchange('refresh_token', {
            refresh_token: refreshToken,
        })
        const fragment = new URLSearchParams(callback.hash.slice(1))
        return {
            ...session,
            providerToken:
                fragment.get('provider_token') ?? session.providerToken,
            providerRefreshToken:
                fragment.get('provider_refresh_token') ??
                session.providerRefreshToken,
        }
    }

    private get proofKey(): string {
        return 'memex-native-oauth:' + new URL(this.deps.apiUrl).origin
    }

    private async exchange(
        grant: 'pkce' | 'id_token' | 'refresh_token',
        credentials: Record<string, string>,
    ): Promise<AuthSessionPayload> {
        const url = new URL('/api/v1/auth/token', this.deps.apiUrl)
        url.searchParams.set('grant_type', grant)
        const response = await fetch(url.href, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-memex-key': this.deps.publishableKey,
                authorization: 'Bearer ' + this.deps.publishableKey,
            },
            body: JSON.stringify(credentials),
            redirect: 'error',
        })
        const result = await response.json()
        if (
            response.status === 401 &&
            result.code === 'mfa_required' &&
            typeof result.challenge === 'string'
        ) {
            throw new OAuthTwoFactorRequired(result.challenge)
        }
        if (
            !response.ok ||
            typeof result.access_token !== 'string' ||
            typeof result.refresh_token !== 'string'
        ) {
            throw new Error(
                'The sign-in request could not be completed. Please sign in again.',
            )
        }
        return toAuthSessionPayload(result)
    }

    async refreshAuthSession(
        session: AuthSessionPayload,
    ): Promise<AuthSessionPayload> {
        return this.exchange('refresh_token', {
            refresh_token: session.refreshToken,
        })
    }

    private async getGoogleSignin(): Promise<GoogleSigninApi> {
        if (!this.googleSigninPromise) {
            this.googleSigninPromise = this.deps.loadGoogleSignin
                ? this.deps.loadGoogleSignin()
                : import('@react-native-google-signin/google-signin').then(
                      (module) => module.GoogleSignin,
                  )
        }
        return this.googleSigninPromise
    }

    private configureGoogleSignin(googleSignin: GoogleSigninApi): void {
        if (!this.deps.googleWebClientId) {
            throw new Error(
                'Missing Google Sign-In env var: EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID',
            )
        }
        if (this.deps.platform === 'ios' && !this.deps.googleIosClientId) {
            throw new Error(
                'Missing Google Sign-In env var: EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID',
            )
        }

        const configKey = `${this.deps.platform}:${this.deps.googleWebClientId}:${this.deps.googleIosClientId}`
        if (this.googleConfigKey === configKey) {
            return
        }
        googleSignin.configure({
            webClientId: this.deps.googleWebClientId,
            ...(this.deps.googleIosClientId
                ? { iosClientId: this.deps.googleIosClientId }
                : {}),
        })
        this.googleConfigKey = configKey
    }
}

let configuredNativeOAuthService: NativeOAuthService | null = null

export function configureNativeMobileOAuthService(
    service: NativeOAuthService,
): void {
    configuredNativeOAuthService = service
}

export function getNativeMobileOAuthService(
    _deps: NativeOAuthServiceDependencies,
): NativeOAuthService {
    if (!configuredNativeOAuthService) {
        throw new Error('NativeOAuthService has not been configured.')
    }
    return configuredNativeOAuthService
}

export function resetNativeMobileOAuthServicesForTests(): void {
    configuredNativeOAuthService = null
}
