import { WebViewMobileBrowserService } from "@/features/mobile-browser/services/web-view-mobile-browser-service";
import { WebExtensionService } from "@/features/web-extension-api/services";
import { BrowserMobileActionSidebarBridgeService } from "@/features/mobile-browser/services/browser-mobile-action-sidebar-bridge-service";
import { CryptoService } from "@app/common/services/crypto";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { UserProfileImageService } from "@/features/user-profile/services/user-profile-image-service";
import { FirebaseMigrationAuthService } from "@/features/user-data-migration/services/firebase-migration-auth-service";
import { LocalStorageStorage } from "@/features/local-storage/storage";
import type { SubscriptionOAuthProvider } from "@/features/auth/services/types";
import { ChatgptLoginService } from "@/features/auth/services/chatgpt-login-service";
import { ClaudeLoginService } from "@/features/auth/services/claude-login-service";
import { GrokLoginService } from "@/features/auth/services/grok-login-service";
import { NativeAuthBridgeService } from "@/features/auth/services/native-auth-bridge-service";
import { BrowserGlobalUIService } from "@/features/global-ui-state/services/browser-global-ui-service";
import { createUpgradeFlowService } from "@/features/app-runtime/create-upgrade-flow-service";
import { AdminUpdateService } from "@/features/self-hosting/services/admin-update-service";
import { ExtensionPairingService } from "@/features/self-hosting/services/extension-pairing-service";
import { MobileInstanceBridgeService } from "@/features/self-hosting/services/mobile-instance-bridge-service";
import type { SharedServices } from "./types";
import type { SharedServicesDeps } from "./types";

export function setupSharedServices(deps: SharedServicesDeps): SharedServices {
  const environment = import.meta.env ?? {};
  const subscriptionOAuthProviders: SubscriptionOAuthProvider[] = [];
  // Older builds supply these flags as URLs. Only their presence enables a provider.
  const chatgpt = Boolean(environment.VITE_CHATGPT_LOGIN_ORIGIN);
  if (chatgpt) subscriptionOAuthProviders.push("chatgpt");
  if (chatgpt || environment.VITE_CLAUDE_LOGIN_ORIGIN) {
    subscriptionOAuthProviders.push("claude");
  }
  if (chatgpt || environment.VITE_GROK_LOGIN_ORIGIN) {
    subscriptionOAuthProviders.push("grok");
  }
  const getChromeRuntime = () =>
    typeof chrome === "undefined" ? undefined : chrome.runtime;
  const windowObject = typeof window === "undefined" ? undefined : window;
  return {
    logger: new ConsoleLoggerService({ minLevel: "debug" }),
    buildFlags: {
      isWebApp: String(import.meta.env.VITE_IS_WEB_APP) === "true",
    },
    authPageBuildConfig: {
      isWebApp: Boolean(environment.VITE_IS_WEB_APP),
      subscriptionOAuthProviders,
    },
    subscriptionLogins: {
      createChatgptLogin: (loginDeps) => new ChatgptLoginService(loginDeps),
      createClaudeLogin: (loginDeps) => new ClaudeLoginService(loginDeps),
      createGrokLogin: (loginDeps) => new GrokLoginService(loginDeps),
    },
    nativeAuthBridge: new NativeAuthBridgeService({
      getWindow: () => (typeof window === "undefined" ? undefined : window),
      setTimeout: (callback, timeout) => window.setTimeout(callback, timeout),
    }),
    localStorage: new LocalStorageStorage({
      storage: deps.webExtAPIs.storage.local,
    }),
    crypto: new CryptoService(globalThis.crypto),
    userProfileImage: new UserProfileImageService({
      createFileReader: () => new FileReader(),
      createImage: () => new Image(),
      createCanvas: () => document.createElement("canvas"),
      createObjectUrl: (blob) => URL.createObjectURL(blob),
      revokeObjectUrl: (url) => URL.revokeObjectURL(url),
      createFile: (bits, name, options) => new File(bits, name, options),
      now: () => Date.now(),
    }),
    legacyMigrationAuth: new FirebaseMigrationAuthService({
      apiKey: import.meta.env.VITE_V1_FIREBASE_API_KEY?.trim(),
      authDomain: import.meta.env.VITE_V1_FIREBASE_AUTH_DOMAIN?.trim(),
      projectId: import.meta.env.VITE_V1_FIREBASE_PROJECT_ID?.trim(),
    }),
    runtimeConfig: deps.runtimeConfig,
    globalUIBrowser: new BrowserGlobalUIService(),
    upgradeFlow: createUpgradeFlowService(),
    adminUpdate: deps.adminUpdate ?? new AdminUpdateService(),
    extensionPairing: new ExtensionPairingService({
      fetch: (...args) => fetch(...args),
    }),
    mobileInstanceBridge: new MobileInstanceBridgeService({ windowObject }),
    searchPerformanceConfig: {
      // Obsidian submissions must not ship client-side telemetry.
      enabled: !import.meta.env.VITE_IS_OBSIDIAN,
      browserPlatform: import.meta.env.VITE_IS_WEB_APP ? "web" : "extension",
    },
    mobileBrowser: new WebViewMobileBrowserService({
      getWindow: () => window,
    }),
    webExtension: new WebExtensionService({
      runtime: getChromeRuntime(),
      windowObject,
      getChromeRuntime,
    }),
    mobileActionSidebarBridge: new BrowserMobileActionSidebarBridgeService({
      window: windowObject,
    }),
  };
}
