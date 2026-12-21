import type { AuthSessionPayload } from '@app/common/features/auth/services/types'

export type NativeVibrationPattern = number | number[]

export type NativeOAuthProvider = 'apple' | 'google' | 'twitter'

export interface NativeLinkingServiceInterface {
    getInitialUrl(): Promise<string | null>
    subscribeToUrls(listener: (url: string) => void): () => void
    openUrl(url: string): Promise<void>
}

export interface NativeInteractionServiceInterface {
    subscribeToHardwareBackPress(listener: () => boolean): () => void
    vibrate(pattern: NativeVibrationPattern): void
}

export interface NativeAuthBrowserResult {
    status: 'success' | 'cancelled' | 'failed'
    url?: string
}

export interface NativeAuthBrowserServiceInterface {
    openAuthSession(
        authorizeUrl: string,
        callbackUrl: string,
    ): Promise<NativeAuthBrowserResult>
}

export interface NativeShareRequest {
    title?: string
    text?: string
    url?: string
}

export interface NativeShareResult {
    status: 'shared' | 'dismissed'
    activityType?: string
}

export interface NativeShareServiceInterface {
    share(request: NativeShareRequest): Promise<NativeShareResult>
}

export interface NativeFetchRequest {
    url: string
    method: string
    headers: Record<string, string>
    body?: string
}

export interface NativeFetchResult {
    status: number
    statusText: string
    headers: Record<string, string>
    body: string | null
}

export interface NativeFetchServiceInterface {
    request(request: NativeFetchRequest): Promise<NativeFetchResult>
}

export interface NativeOAuthServiceInterface {
    signInWithGoogle(): Promise<AuthSessionPayload>
    requestAuthorizeUrl(params: {
        provider: NativeOAuthProvider
        callbackUrl: string
        scopes?: string
        linkAccessToken?: string
    }): Promise<string>
    completeFromCallbackUrl(callbackUrl: string): Promise<AuthSessionPayload>
    refreshAuthSession(session: AuthSessionPayload): Promise<AuthSessionPayload>
}
