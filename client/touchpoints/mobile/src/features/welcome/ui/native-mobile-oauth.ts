import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import type { SupportedMobileOAuthProvider } from '@app/common/features/auth/mobile-oauth-bridge'
import {
    getNativeMobileOAuthService,
    resetNativeMobileOAuthServicesForTests,
} from '../services/native-oauth-service'
import {
    getNativeMobileGoogleIosClientId,
    getNativeMobileGoogleWebClientId,
    getNativeMobilePublishableKey,
    getNativeMobileApiUrl,
    isExpoGoApp,
    type MobilePlatform,
} from './native-mobile-runtime-config'

export {
    getNativeMobileGoogleIosClientId,
    getNativeMobileGoogleWebClientId,
    getNativeMobilePublishableKey,
    getNativeMobileApiUrl,
    isExpoGoApp,
    type MobilePlatform,
} from './native-mobile-runtime-config'

export function resetNativeMobileOAuthStateForTests(): void {
    resetNativeMobileOAuthServicesForTests()
}

function getCompatibilityService(platform: MobilePlatform) {
    return getNativeMobileOAuthService({
        platform,
        apiUrl: getNativeMobileApiUrl(platform),
        publishableKey: getNativeMobilePublishableKey(),
        googleWebClientId: getNativeMobileGoogleWebClientId(),
        googleIosClientId: getNativeMobileGoogleIosClientId(),
        isExpoGo: isExpoGoApp(),
    })
}

export function signInWithNativeGoogle(params: {
    platform: MobilePlatform
}): Promise<AuthSessionPayload> {
    return getCompatibilityService(params.platform).signInWithGoogle()
}

export function requestNativeMobileOAuthAuthorizeUrl(params: {
    provider: SupportedMobileOAuthProvider
    callbackUrl: string
    platform: MobilePlatform
    scopes?: string
}): Promise<string> {
    return getCompatibilityService(params.platform).requestAuthorizeUrl({
        provider: params.provider,
        callbackUrl: params.callbackUrl,
        scopes: params.scopes,
    })
}

export function completeNativeMobileOAuthFromCallbackUrl(params: {
    callbackUrl: string
    platform: MobilePlatform
}): Promise<AuthSessionPayload> {
    return getCompatibilityService(params.platform).completeFromCallbackUrl(
        params.callbackUrl,
    )
}

export function refreshNativeMobileAuthSession(params: {
    platform: MobilePlatform
    session: AuthSessionPayload
}): Promise<AuthSessionPayload> {
    return getCompatibilityService(params.platform).refreshAuthSession(
        params.session,
    )
}
