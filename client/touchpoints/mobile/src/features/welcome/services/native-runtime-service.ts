import ExpoConstants from 'expo-constants'
import * as ExpoLinking from 'expo-linking'
import { getShareExtensionKey } from 'expo-share-intent'
import { canonicalMobileBackendOrigin } from '~/utils/backend-origin'
import {
    buildMobileWebAppRuntimeUrl,
    normalizeLocalUrlForPlatform,
    type MobileWebAppPathname,
} from '../ui/mobile-web-app-url'
import {
    DEFAULT_LOCAL_MEMEX_GATEWAY_ORIGIN,
    HOSTED_MEMEX_PUBLIC_ORIGIN,
    resolveMemexPublicEndpoints,
} from '@app/common/features/self-hosting/endpoints'
import type { MemexInstanceDiscovery } from '@app/common/features/self-hosting/contracts'
import type { MemexWebRuntimeConfig } from '@app/common/features/self-hosting/runtime-config'
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from '@app/common/features/self-hosting/runtime-config-global'

export type MobilePlatform = 'ios' | 'android'

const PRODUCTION_PUBLISHABLE_KEY =
    'mx_publishable_oF2D-C0HqeerVe-bj9ly1YoAx2Vl5giJ'

export interface NativeRuntimeServiceInterface {
    readonly platform: MobilePlatform
    readonly isDevelopment: boolean
    readonly appVersion: string
    readonly androidPackageName: string | undefined
    readonly iosBundleIdentifier: string | undefined
    readonly shareExtensionKey: string
    readonly webBackendConfigScript?: string
    getMobileWebAppHostCandidates(): (string | undefined)[]
    getMobileWebAppUrl(pathname: MobileWebAppPathname): string
    getMobileOAuthCallbackUrl(): string
    getExpoHostedOAuthCallbackUrl(): string | null
    getNativeMobilePublicOrigin(platform?: MobilePlatform): string
    getNativeMobileApiUrl(platform?: MobilePlatform): string
    getNativeMobileFunctionsUrl(platform?: MobilePlatform): string
    getNativeMobilePublishableKey(): string
    getNativeMobileGoogleWebClientId(): string
    getNativeMobileGoogleIosClientId(): string
    shouldUseProductionBackend(): boolean
    isExpoGoApp(): boolean
}

export interface NativeRuntimeServiceDependencies {
    instance?: MemexInstanceDiscovery
    webRuntimeConfig?: MemexWebRuntimeConfig
    localWebPort?: string
    platform: MobilePlatform
    constants: typeof ExpoConstants
    linking: Pick<typeof ExpoLinking, 'createURL'>
    getShareExtensionKey: typeof getShareExtensionKey
    isDevelopment: boolean
}

function extractHost(value: string | undefined): string | undefined {
    if (!value) {
        return undefined
    }
    try {
        const parsed = new URL(
            value.includes('://') ? value : `http://${value}`,
        )
        return parsed.hostname || undefined
    } catch {
        return value.split(':')[0]?.trim() || undefined
    }
}

export class NativeRuntimeService implements NativeRuntimeServiceInterface {
    readonly platform: MobilePlatform
    readonly webBackendConfigScript: string

    constructor(private readonly deps: NativeRuntimeServiceDependencies) {
        this.platform = deps.platform
        const globals = {
            MEMEX_PUBLIC_ORIGIN: this.getNativeMobilePublicOrigin(),
            MEMEX_PUBLISHABLE_KEY: this.getNativeMobilePublishableKey(),
            [MEMEX_RUNTIME_CONFIG_GLOBAL]: deps.webRuntimeConfig,
        }
        this.webBackendConfigScript = `Object.assign(globalThis, ${JSON.stringify(globals).replaceAll('<', '\\u003c')});`
    }

    get isDevelopment(): boolean {
        return this.deps.isDevelopment
    }

    get appVersion(): string {
        return this.deps.constants.expoConfig?.version ?? '1.0.3'
    }

    get androidPackageName(): string | undefined {
        return this.deps.constants.expoConfig?.android?.package
    }

    get iosBundleIdentifier(): string | undefined {
        return this.deps.constants.expoConfig?.ios?.bundleIdentifier
    }

    get shareExtensionKey(): string {
        return this.deps.getShareExtensionKey({ scheme: 'memex' })
    }

    getMobileWebAppHostCandidates(): (string | undefined)[] {
        return [
            this.deps.constants.expoConfig?.hostUri,
            (
                this.deps.constants.expoGoConfig as {
                    debuggerHost?: string
                } | null
            )?.debuggerHost,
            (
                this.deps.constants.manifest2 as {
                    extra?: { expoClient?: { hostUri?: string } }
                } | null
            )?.extra?.expoClient?.hostUri,
            (() => {
                try {
                    return this.deps.linking.createURL('/')
                } catch {
                    return undefined
                }
            })(),
        ]
    }

    getMobileWebAppUrl(pathname: MobileWebAppPathname): string {
        const configuredWebAppOrigin = (
            process.env.EXPO_PUBLIC_MEMEX_WEB_APP_ORIGIN || ''
        ).trim()
        const publicOrigin =
            this.deps.instance || this.shouldUseProductionBackend()
                ? this.getNativeMobilePublicOrigin()
                : configuredWebAppOrigin || this.configuredPublicOrigin
        return buildMobileWebAppRuntimeUrl({
            pathname,
            platform: this.platform,
            overrideUrl: publicOrigin,
            useProductionBackend: this.shouldUseProductionBackend(),
            isDev: this.deps.isDevelopment,
            hostCandidates: this.getMobileWebAppHostCandidates(),
            localWebPort: this.deps.localWebPort,
        })
    }

    getExpoHostedOAuthCallbackUrl(): string | null {
        if (!this.isExpoGoApp()) {
            return null
        }

        const expoGoDebuggerHost = (
            this.deps.constants.expoGoConfig as {
                debuggerHost?: string
            } | null
        )?.debuggerHost

        const hostUri = [
            expoGoDebuggerHost,
            (
                this.deps.constants.manifest2 as {
                    extra?: { expoClient?: { hostUri?: string } }
                } | null
            )?.extra?.expoClient?.hostUri,
            this.deps.constants.expoConfig?.hostUri,
        ].find((candidate) => !!candidate)
        if (!hostUri) {
            return null
        }
        return `exp://${hostUri.replace(/^exp:\/\//, '').replace(/^https?:\/\//, '')}/--/auth/callback`
    }

    getMobileOAuthCallbackUrl(): string {
        const explicitRedirect =
            process.env.EXPO_PUBLIC_OAUTH_REDIRECT_URL?.trim()
        if (explicitRedirect) {
            const callback = new URL(explicitRedirect)
            if (
                callback.protocol === 'https:' ||
                callback.protocol === 'http:'
            ) {
                const instanceCallback = new URL(
                    this.getNativeMobilePublicOrigin(),
                )
                instanceCallback.pathname = callback.pathname
                instanceCallback.search = callback.search
                return instanceCallback.href
            }
            return explicitRedirect
        }
        return (
            this.getExpoHostedOAuthCallbackUrl() ??
            this.deps.linking.createURL('auth/callback', { scheme: 'memex' })
        )
    }

    getNativeMobileApiUrl(platform: MobilePlatform = this.platform): string {
        return this.getNativeMobilePublicOrigin(platform)
    }

    private get configuredPublicOrigin(): string | undefined {
        const manifestOrigin: unknown =
            this.deps.constants.expoConfig?.extra?.memexPublicOrigin
        return (
            this.deps.instance?.publicOrigin ||
            (typeof manifestOrigin === 'string' && manifestOrigin.trim()) ||
            process.env.EXPO_PUBLIC_MEMEX_PUBLIC_ORIGIN?.trim()
        )
    }

    getNativeMobilePublicOrigin(
        platform: MobilePlatform = this.platform,
    ): string {
        const url =
            this.configuredPublicOrigin ||
            (this.shouldUseProductionBackend()
                ? HOSTED_MEMEX_PUBLIC_ORIGIN
                : DEFAULT_LOCAL_MEMEX_GATEWAY_ORIGIN)
        return canonicalMobileBackendOrigin(
            normalizeLocalUrlForPlatform({
                url: resolveMemexPublicEndpoints(url).publicOrigin,
                platform,
                host: this.getNativeMobileRuntimeHost(),
            }),
        )
    }

    getNativeMobileFunctionsUrl(
        platform: MobilePlatform = this.platform,
    ): string {
        const publicOrigin = this.getNativeMobilePublicOrigin(platform)
        return resolveMemexPublicEndpoints(publicOrigin).functionsUrl
    }

    getNativeMobilePublishableKey(): string {
        return (
            this.deps.instance?.publishableKey ||
            this.deps.constants.expoConfig?.extra?.memexPublishableKey ||
            process.env.EXPO_PUBLIC_MEMEX_PUBLISHABLE_KEY?.trim() ||
            (this.getNativeMobilePublicOrigin() === HOSTED_MEMEX_PUBLIC_ORIGIN
                ? PRODUCTION_PUBLISHABLE_KEY
                : '')
        )
    }

    getNativeMobileGoogleWebClientId(): string {
        return (process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || '').trim()
    }

    getNativeMobileGoogleIosClientId(): string {
        return (process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || '').trim()
    }

    shouldUseProductionBackend(): boolean {
        if (
            process.env.MOBILE_LOCAL_BACKEND_HOST?.trim() ||
            process.env.EXPO_PUBLIC_MOBILE_LOCAL_BACKEND_HOST?.trim()
        ) {
            return false
        }
        const configured = process.env.EXPO_PUBLIC_USE_PRODUCTION_BACKEND
        return configured == null
            ? !this.deps.isDevelopment
            : configured === '1'
    }

    isExpoGoApp(): boolean {
        return this.deps.constants.appOwnership === 'expo'
    }

    private getNativeMobileRuntimeHost(): string | undefined {
        return [
            process.env.MOBILE_LOCAL_BACKEND_HOST,
            process.env.EXPO_PUBLIC_MOBILE_LOCAL_BACKEND_HOST,
            ...this.getMobileWebAppHostCandidates(),
        ]
            .map((candidate) => extractHost(candidate))
            .find((candidate) => Boolean(candidate))
    }
}

let configuredRuntimeService: NativeRuntimeServiceInterface | null = null

export function configureNativeRuntimeService(
    service: NativeRuntimeServiceInterface,
): void {
    configuredRuntimeService = service
}

export function getNativeRuntimeService(): NativeRuntimeServiceInterface {
    if (!configuredRuntimeService) {
        throw new Error('NativeRuntimeService has not been configured.')
    }
    return configuredRuntimeService
}
