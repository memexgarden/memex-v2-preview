import type { MobileBrowserServiceInterface } from "@/features/mobile-browser/types";
import type { SearchPerformancePlatform } from "@app/common/features/search/performance-types";
import type { WebExtensionServiceInterface } from "@/features/web-extension-api/services";
import type { CryptoServiceInterface } from "@app/common/services/crypto";
import type { UserProfileImageServiceInterface } from "@/features/user-profile/types";
import type { LegacyMigrationAuthServiceInterface } from "@/features/user-data-migration/types";
import type { ClientRuntimeConfig } from "./runtime-config";
import type { LocalStorageStorageInterface } from "@/features/local-storage/storage";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";

export interface ClientBuildFlags {
  isWebApp: boolean;
}

import type {
  AuthPageBuildConfig,
  SubscriptionLoginFactories,
  NativeAuthBridgeServiceInterface,
} from "@/features/auth/services/types";
import type { MobileActionSidebarBridgeServiceInterface } from "@/features/mobile-browser/types";
import type { GlobalUIBrowserServiceInterface } from "@/features/global-ui-state/services/types";
import type { UpgradeFlowServiceInterface } from "@/features/entitlements/types";
import type { AdminUpdateServiceInterface } from "@/features/self-hosting/services/types";
import type {
  ExtensionPairingServiceInterface,
  MobileInstanceBridgeServiceInterface,
} from "@/features/self-hosting/types";

export interface SharedServices {
  logger: LoggerServiceInterface;
  buildFlags: ClientBuildFlags;
  authPageBuildConfig: AuthPageBuildConfig;
  subscriptionLogins: SubscriptionLoginFactories;
  nativeAuthBridge: NativeAuthBridgeServiceInterface;
  localStorage: LocalStorageStorageInterface;
  crypto: CryptoServiceInterface;
  userProfileImage: UserProfileImageServiceInterface;
  legacyMigrationAuth: LegacyMigrationAuthServiceInterface;
  runtimeConfig: ClientRuntimeConfig;
  webExtension: WebExtensionServiceInterface;
  mobileActionSidebarBridge: MobileActionSidebarBridgeServiceInterface;
  globalUIBrowser: GlobalUIBrowserServiceInterface;
  upgradeFlow: UpgradeFlowServiceInterface;
  adminUpdate: AdminUpdateServiceInterface;
  extensionPairing: ExtensionPairingServiceInterface;
  mobileInstanceBridge: MobileInstanceBridgeServiceInterface;
  mobileBrowser: MobileBrowserServiceInterface;
  searchPerformanceConfig: {
    enabled: boolean;
    browserPlatform: Extract<SearchPerformancePlatform, "web" | "extension">;
  };
}

export interface SharedServicesDeps {
  webExtAPIs: typeof chrome;
  runtimeConfig: ClientRuntimeConfig;
  adminUpdate?: AdminUpdateServiceInterface;
}
