import {
    getNativeRuntimeService,
    type MobilePlatform,
} from '../services/native-runtime-service'

export type { MobilePlatform } from '../services/native-runtime-service'

export const shouldUseProductionBackend = (): boolean =>
    getNativeRuntimeService().shouldUseProductionBackend()

export const getNativeMobileApiUrl = (platform: MobilePlatform): string =>
    getNativeRuntimeService().getNativeMobileApiUrl(platform)

export const getNativeMobileFunctionsUrl = (platform: MobilePlatform): string =>
    getNativeRuntimeService().getNativeMobileFunctionsUrl(platform)

export const getNativeMobilePublishableKey = (): string =>
    getNativeRuntimeService().getNativeMobilePublishableKey()

export const getNativeMobileGoogleWebClientId = (): string =>
    getNativeRuntimeService().getNativeMobileGoogleWebClientId()

export const getNativeMobileGoogleIosClientId = (): string =>
    getNativeRuntimeService().getNativeMobileGoogleIosClientId()

export const isExpoGoApp = (): boolean =>
    getNativeRuntimeService().isExpoGoApp()
