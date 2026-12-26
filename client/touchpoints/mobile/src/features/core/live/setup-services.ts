import type { Services } from "../types";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { NativeWebSocketService } from "~/features/welcome/services/native-websocket-service";
import { SentryErrorReportService } from "~/features/error-handling/services/sentry-error-report-service";
import { ErrorHandlingLogic } from "~/features/error-handling/logic/error-handling-logic";
import { createLazyRevenueCatService } from "~/features/core/live/create-lazy-revenue-cat-service";
import * as ExpoLinking from "expo-linking";
import ExpoConstants from "expo-constants";
import { getShareExtensionKey } from "expo-share-intent";
import * as ExpoUpdates from "expo-updates";
import * as SplashScreen from "expo-splash-screen";
import * as SystemUI from "expo-system-ui";
import {
  AppState,
  Appearance,
  BackHandler,
  Dimensions,
  NativeModules,
  Platform,
  Share,
  Vibration,
  useColorScheme,
} from "react-native";
import { MobileContentScriptService } from "~/features/mobile-content-script-cache/services/mobile-content-script-service";
import { NativeAppUpdateService } from "~/features/native-app-update/services/native-app-update-service";
import { AppLifecycleService } from "~/features/mobile-app-update/services/app-lifecycle-service";
import { ExpoUpdatesService } from "~/features/mobile-app-update/services/expo-updates-service";
import { MobileSystemUIService } from "~/features/mobile-app-update/services/mobile-system-ui-service";
import { NativeAuthBrowserService } from "~/features/welcome/services/native-auth-browser-service";
import { NativeFetchService } from "~/features/welcome/services/native-fetch-service";
import { NativeHostEnvironmentService } from "~/features/welcome/services/native-host-environment-service";
import { NativeInteractionService } from "~/features/welcome/services/native-interaction-service";
import { NativeLinkingService } from "~/features/welcome/services/native-linking-service";
import { NativeShareService } from "~/features/welcome/services/native-share-service";
import { NativeOAuthService } from "~/features/welcome/services/native-oauth-service";
import {
  NativeRuntimeService,
  type NativeRuntimeServiceDependencies,
} from "~/features/welcome/services/native-runtime-service";
import { WelcomeCloudService } from "~/features/welcome/services/welcome-cloud-service";
import { NativeSharedFileService } from "~/features/welcome/services/native-shared-file-service";
import { createRuntimeConfig } from "@app/common/features/core/utils/runtime-config";

const IOS_APP_STORE_URL = "https://apps.apple.com/us/app/memex-go/id6759632078";

export function createNativeRuntimeService(
  instance?: NativeRuntimeServiceDependencies["instance"],
  webRuntimeConfig?: NativeRuntimeServiceDependencies["webRuntimeConfig"],
): NativeRuntimeService {
  return new NativeRuntimeService({
    instance,
    webRuntimeConfig,
    localWebPort: process.env.EXPO_PUBLIC_MEMEX_WEB_PORT,
    platform: Platform.OS === "ios" ? "ios" : "android",
    osVersion: Platform.Version != null ? String(Platform.Version) : undefined,
    constants: ExpoConstants,
    linking: ExpoLinking,
    getShareExtensionKey,
    isDevelopment: __DEV__,
  });
}

export function setupServices(
  nativeRuntime = createNativeRuntimeService(),
): Services {
  const runtimeConfig = createRuntimeConfig({
    environment: {
      mode: __DEV__ ? "development" : process.env.NODE_ENV,
      publicOrigin: nativeRuntime.getNativeMobilePublicOrigin(),
      nodeEnv: process.env.NODE_ENV,
    },
  });
  const usesProductionBackend = nativeRuntime.shouldUseProductionBackend();
  const usesProductionRevenueCat = usesProductionBackend || !__DEV__;
  const mobilePlatform = nativeRuntime.platform;
  const currentAppVersion = nativeRuntime.appVersion;
  const androidPackageName = nativeRuntime.androidPackageName;
  const androidRevenueCatApiKey = usesProductionRevenueCat
    ? androidPackageName === "garden.memex.go"
      ? process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_NEW_APP_API_KEY
      : (process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY ??
        process.env.EXPO_PUBLIC_REVENUECAT_API_KEY)
    : (process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY ??
      process.env.EXPO_PUBLIC_REVENUECAT_API_KEY);
  const nativeApiUrl = nativeRuntime.getNativeMobileApiUrl();
  const nativePublishableKey = nativeRuntime.getNativeMobilePublishableKey();
  const nativeOAuth = new NativeOAuthService({
    platform: mobilePlatform,
    apiUrl: nativeApiUrl,
    publishableKey: nativePublishableKey,
    googleWebClientId: nativeRuntime.getNativeMobileGoogleWebClientId(),
    googleIosClientId: nativeRuntime.getNativeMobileGoogleIosClientId(),
    isExpoGo: nativeRuntime.isExpoGoApp(),
  });
  const appLifecycle = new AppLifecycleService({
    platform: mobilePlatform,
    appState: AppState,
    appearance: Appearance,
    useColorScheme,
    scheduleAfterPaint: (listener) => setImmediate(listener),
  });
  const sentry = new SentryErrorReportService({
    dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
    isProduction: process.env.NODE_ENV === "production",
    fetch: globalThis.fetch,
    logger: new ConsoleLoggerService({ minLevel: "warn" }),
  });
  const services: Services = {
    appLifecycle,
    errorHandling: new ErrorHandlingLogic({
      service: sentry,
      scheduleAfterFirstPaint: (listener) =>
        appLifecycle.runAfterPaint(listener),
    }),
    expoUpdates: new ExpoUpdatesService({
      updates: ExpoUpdates,
      isDevelopment: __DEV__,
    }),
    mobileContentScript: new MobileContentScriptService({
      fetch: globalThis.fetch,
    }),
    nativeAppUpdate: new NativeAppUpdateService({
      platform: mobilePlatform,
      currentVersion: currentAppVersion,
      fetch: globalThis.fetch,
      isEnabled: !__DEV__,
      androidNativeUpdateModule: NativeModules.NativeAppUpdateModule as
        | {
            checkForUpdate: () => Promise<{
              isAvailable?: unknown;
              availableVersionCode?: unknown;
            }>;
          }
        | undefined,
      iosBundleIdentifier: nativeRuntime.iosBundleIdentifier,
      iosStoreUrl: IOS_APP_STORE_URL,
      androidPackageName,
      androidStoreUrl: androidPackageName
        ? `https://play.google.com/store/apps/details?id=${encodeURIComponent(androidPackageName)}`
        : "https://play.google.com/store/apps/details?id=garden.memex.mobile",
    }),
    nativeAuthBrowser: new NativeAuthBrowserService({
      platform: mobilePlatform,
      loadWebBrowser: () => import("expo-web-browser"),
    }),
    nativeFetch: new NativeFetchService({ fetch: globalThis.fetch }),
    nativeWebSocket: new NativeWebSocketService(),
    nativeHostEnvironment: new NativeHostEnvironmentService({
      platform: mobilePlatform,
      dimensions: Dimensions,
      isPad: "isPad" in Platform && Platform.isPad === true,
      isMacCatalyst:
        "isMacCatalyst" in Platform && Platform.isMacCatalyst === true,
      interfaceIdiom:
        "interfaceIdiom" in Platform.constants
          ? Platform.constants.interfaceIdiom
          : undefined,
      nativeModule: NativeModules.NativeHostEnvironmentModule as
        { isIOSAppOnMac?: boolean } | undefined,
    }),
    nativeInteraction: new NativeInteractionService({
      backHandler: BackHandler,
      vibration: Vibration,
    }),
    nativeLinking: new NativeLinkingService({ linking: ExpoLinking }),
    nativeOAuth,
    nativeRuntime,
    nativeSharedFile: new NativeSharedFileService({
      createRequest: () => new XMLHttpRequest(),
      createReader: () => new FileReader(),
    }),
    nativeShare: new NativeShareService({
      platform: mobilePlatform,
      share: Share,
    }),
    revenuecat: createLazyRevenueCatService({
      deps: {
        iosApiKey:
          (usesProductionRevenueCat
            ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_PRODUCTION_API_KEY
            : process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY) ??
          process.env.EXPO_PUBLIC_REVENUECAT_API_KEY,
        androidApiKey: androidRevenueCatApiKey,
      },
    }),
    runtimeConfig,
    mobileSystemUI: new MobileSystemUIService({
      splashScreen: SplashScreen,
      systemUI: SystemUI,
    }),
    welcomeCloud: new WelcomeCloudService({ fetch: globalThis.fetch }),
  };

  return services;
}
