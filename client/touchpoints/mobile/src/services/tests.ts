import type { Services } from './types'
import { InMemoryErrorHandlingService } from '@/features/error-handling/services/in-memory'
import { createRuntimeConfig } from '@app/common/services/runtime-config'
import { ShellThemeStorage } from '~/features/global-ui-state/storage'
import { NativeAuthSessionStorage } from '~/features/auth/storage'
import { InMemoryNativeAppUpdateService } from '~/features/native-app-update/services/test'
import type { MobileStorageModules } from '~/storage/types'

class InMemoryAsyncStorage {
    private storage = new Map<string, string>()

    async getItem(key: string): Promise<string | null> {
        return this.storage.get(key) ?? null
    }

    async setItem(key: string, value: string): Promise<void> {
        this.storage.set(key, value)
    }

    async removeItem(key: string): Promise<void> {
        this.storage.delete(key)
    }
}

export function setupTestStorage(): MobileStorageModules {
    const asyncStorage = new InMemoryAsyncStorage()
    const files = new Map<string, string>()
    const fileSystem: MobileStorageModules['fileSystem'] = {
        cacheDirectory: 'file:///cache/',
        getInfoAsync: async (uri) => ({
            exists: files.has(uri),
            size: files.get(uri)?.length ?? 0,
        }),
        makeDirectoryAsync: async () => undefined,
        readAsStringAsync: async (uri) => {
            const contents = files.get(uri)
            if (contents == null) {
                throw new Error(`Test file not found: ${uri}`)
            }
            return contents
        },
        writeAsStringAsync: async (uri, contents) => {
            files.set(uri, contents)
        },
        deleteAsync: async (uri) => {
            files.delete(uri)
        },
    }
    return {
        asyncStorage,
        fileSystem,
        nativeAuthSession: new NativeAuthSessionStorage(asyncStorage, {
            storageScope: 'test',
        }),
        shellTheme: new ShellThemeStorage(asyncStorage),
    }
}

export function setupTestServices(): Services {
    const unmocked = async (): Promise<never> => {
        throw new Error('Test service method is not mocked')
    }
    const unsubscribe = () => () => undefined
    const publicOrigin = 'http://127.0.0.1:54321'
    return {
        appLifecycle: {
            isActive: () => true,
            subscribe: unsubscribe,
            getSystemColorScheme: () => 'light',
            subscribeWhenActive: unsubscribe,
            runAfterInteractions: (listener) => listener(),
            runAfterPaint: (listener) => listener(),
        },
        errorHandling: new InMemoryErrorHandlingService(),
        expoUpdates: {
            isAvailable: () => false,
            checkForUpdate: unmocked,
            fetchUpdate: unmocked,
            reload: unmocked,
        },
        mobileContentScript: { fetch: unmocked },
        nativeAppUpdate: new InMemoryNativeAppUpdateService(),
        nativeAuthBrowser: { openAuthSession: unmocked },
        nativeFetch: { request: unmocked },
        nativeWebSocket: {
            open: () => {
                throw new Error('nativeWebSocket.open is not mocked')
            },
        },
        nativeHostEnvironment: {
            isNativeDesktopHost: () => false,
            isNativeTabletHost: () => false,
            getWindowDimensions: () => ({
                width: 390,
                height: 844,
                scale: 3,
                fontScale: 1,
            }),
            subscribeToWindowDimensions: unsubscribe,
        },
        nativeInteraction: {
            subscribeToHardwareBackPress: unsubscribe,
            vibrate: () => undefined,
        },
        nativeLinking: {
            getInitialUrl: async () => null,
            subscribeToUrls: unsubscribe,
            openUrl: unmocked,
        },
        nativeOAuth: {
            signInWithGoogle: unmocked,
            requestAuthorizeUrl: unmocked,
            completeFromCallbackUrl: unmocked,
            refreshAuthSession: unmocked,
        },
        nativeRuntime: {
            platform: 'ios',
            isDevelopment: true,
            appVersion: '1.0.3',
            androidPackageName: undefined,
            iosBundleIdentifier: undefined,
            shareExtensionKey: 'memexShareKey',
            getMobileWebAppHostCandidates: () => [],
            getMobileWebAppUrl: (pathname) =>
                `http://127.0.0.1:3000${pathname}`,
            getMobileOAuthCallbackUrl: () => 'memex://auth/callback',
            getExpoHostedOAuthCallbackUrl: () => null,
            getNativeMobilePublicOrigin: () => publicOrigin,
            getNativeMobileApiUrl: () => publicOrigin,
            getNativeMobileFunctionsUrl: () => `${publicOrigin}/functions/v1`,
            getNativeMobilePublishableKey: () => '',
            getNativeMobileGoogleWebClientId: () => '',
            getNativeMobileGoogleIosClientId: () => '',
            shouldUseProductionBackend: () => false,
            isExpoGoApp: () => false,
        },
        nativeSharedFile: { readAsDataUrl: unmocked },
        nativeShare: { share: unmocked },
        revenuecat: {
            configure: async () => undefined,
            syncUser: async () => undefined,
            presentUpgradeOffer: async ({ requestId, source }) => ({
                requestId,
                source,
                status: 'cancelled',
            }),
            restorePurchases: async ({ requestId, source }) => ({
                requestId,
                source,
                outcome: 'up_to_date',
            }),
        },
        runtimeConfig: createRuntimeConfig({
            environment: { mode: 'test', publicOrigin },
            localPublicImageFunctionBaseUrl: `${publicOrigin}/functions/v1/public-image`,
        }),
        mobileSystemUI: {
            preventSplashAutoHide: async () => undefined,
            hideSplash: async () => undefined,
            setBackgroundColor: async () => undefined,
        },
        welcomeCloud: {
            savePageAnnotation: unmocked,
            saveContentEntity: unmocked,
            saveSharedImageUrl: unmocked,
        },
    }
}
