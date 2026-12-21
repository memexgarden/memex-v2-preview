import type { ErrorHandlingServiceInterface } from '@app/common/features/error-handling/services/types'
import type { RevenueCatServiceInterface } from '~/features/entitlements/services/types'
import type { MobileContentScriptServiceInterface } from '~/features/mobile-content-script-cache/services/types'
import type { NativeAppUpdateServiceInterface } from '~/features/native-app-update/services/types'
import type {
    AppLifecycleServiceInterface,
    ExpoUpdatesServiceInterface,
    MobileSystemUIServiceInterface,
} from '~/features/mobile-app-update/services'
import type {
    NativeAuthBrowserServiceInterface,
    NativeFetchServiceInterface,
    NativeHostEnvironmentServiceInterface,
    NativeInteractionServiceInterface,
    NativeLinkingServiceInterface,
    NativeOAuthServiceInterface,
    NativeRuntimeServiceInterface,
    NativeSharedFileServiceInterface,
    NativeShareServiceInterface,
    WelcomeCloudServiceInterface,
} from '~/features/welcome/services'
import type { RuntimeConfig } from '@app/common/services/runtime-config'
import type { NativeWebSocketServiceInterface } from '~/features/welcome/services/native-websocket-service'

export interface Services {
    appLifecycle: AppLifecycleServiceInterface
    errorHandling: ErrorHandlingServiceInterface
    expoUpdates: ExpoUpdatesServiceInterface
    mobileContentScript: MobileContentScriptServiceInterface
    nativeAppUpdate: NativeAppUpdateServiceInterface
    nativeAuthBrowser: NativeAuthBrowserServiceInterface
    nativeFetch: NativeFetchServiceInterface
    nativeWebSocket: NativeWebSocketServiceInterface
    nativeHostEnvironment: NativeHostEnvironmentServiceInterface
    nativeInteraction: NativeInteractionServiceInterface
    nativeLinking: NativeLinkingServiceInterface
    nativeOAuth: NativeOAuthServiceInterface
    nativeRuntime: NativeRuntimeServiceInterface
    nativeSharedFile: NativeSharedFileServiceInterface
    nativeShare: NativeShareServiceInterface
    revenuecat: RevenueCatServiceInterface
    runtimeConfig: RuntimeConfig
    mobileSystemUI: MobileSystemUIServiceInterface
    welcomeCloud: WelcomeCloudServiceInterface
}
