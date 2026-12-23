import type { ErrorHandlingServiceInterface } from "@app/common/features/error-handling/services/types";
import type { RevenueCatServiceInterface } from "~/features/entitlements/services/types";
import type { MobileContentScriptServiceInterface } from "~/features/mobile-content-script-cache/services/types";
import type { NativeAppUpdateServiceInterface } from "~/features/native-app-update/services/types";
import type {
  AppLifecycleServiceInterface,
  ExpoUpdatesServiceInterface,
  MobileSystemUIServiceInterface,
} from "~/features/mobile-app-update/services/types";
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
  NativeWebSocketServiceInterface,
  WelcomeCloudServiceInterface,
} from "~/features/welcome/services/types";
import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { StoredShellTheme } from "~/features/global-ui-state/storage/types";
import type { Background } from "~/features/core/logic/types";
import type { NativeHostInstance } from "@app/common/features/ui-environment/types";
import type { MobileInstanceBackgroundRemoteInterface } from "~/features/welcome/logic/types";

export interface Services {
  appLifecycle: AppLifecycleServiceInterface;
  errorHandling: ErrorHandlingServiceInterface;
  expoUpdates: ExpoUpdatesServiceInterface;
  mobileContentScript: MobileContentScriptServiceInterface;
  nativeAppUpdate: NativeAppUpdateServiceInterface;
  nativeAuthBrowser: NativeAuthBrowserServiceInterface;
  nativeFetch: NativeFetchServiceInterface;
  nativeWebSocket: NativeWebSocketServiceInterface;
  nativeHostEnvironment: NativeHostEnvironmentServiceInterface;
  nativeInteraction: NativeInteractionServiceInterface;
  nativeLinking: NativeLinkingServiceInterface;
  nativeOAuth: NativeOAuthServiceInterface;
  nativeRuntime: NativeRuntimeServiceInterface;
  nativeSharedFile: NativeSharedFileServiceInterface;
  nativeShare: NativeShareServiceInterface;
  revenuecat: RevenueCatServiceInterface;
  runtimeConfig: RuntimeConfig;
  mobileSystemUI: MobileSystemUIServiceInterface;
  welcomeCloud: WelcomeCloudServiceInterface;
}

export interface AppDependencies {
  background: Background;
  services: Services;
  preloadedTheme?: StoredShellTheme;
}

export interface MobileInstanceBootFailure {
  status: "failed";
  errorMessage: string;
  /** `selectedOrigin` is the self-hosted origin the person chose, or null when the default deployment failed. */
  instance: NativeHostInstance;
  preloadedTheme?: StoredShellTheme;
  /** Set up for the default deployment, so reporting does not depend on the failed instance. */
  services: Services;
  mobileInstance: MobileInstanceBackgroundRemoteInterface;
}

export type MobileInstanceBoot =
  | { status: "ready"; dependencies: AppDependencies }
  | MobileInstanceBootFailure;
