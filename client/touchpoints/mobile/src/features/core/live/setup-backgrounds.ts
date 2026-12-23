import { AuthBackgroundLogic } from "~/features/auth/logic/auth-background-logic";
import { GlobalUIBackgroundLogic } from "~/features/global-ui-state/logic/global-ui-background-logic";
import { MobileContentScriptBackgroundLogic } from "~/features/mobile-content-script-cache/logic/mobile-content-script-background-logic";
import { MobileContentScriptStorage } from "~/features/mobile-content-script-cache/storage/mobile-content-script-storage";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import { calculateSha256Hex } from "~/features/core/utils/sha256";
import { WelcomeBackgroundLogic } from "~/features/welcome/logic/welcome-background-logic";
import { SavedPageBackgroundLogic } from "~/features/welcome/logic/saved-page-background-logic";
import { LinkSaveQueueBackgroundLogic } from "~/features/welcome/logic/link-save-queue-background-logic";
import { MobileInstanceBackgroundLogic } from "~/features/welcome/logic/mobile-instance-background-logic";
import type { MobileInstanceBackgroundDependencies } from "~/features/welcome/logic/types";
import { WelcomeStorage } from "~/features/welcome/storage/welcome-storage";
import type { Services } from "~/features/core/types";
import type { MobileStorageModules } from "~/features/core/live/setup-storage";
import type { Background } from "../logic/types";

export type { Background } from "../logic/types";

export function setupBackgrounds(
  services: Services,
  storage: MobileStorageModules,
  mobileInstance?: MobileInstanceBackgroundDependencies,
): Background {
  const usesProductionBackend =
    services.nativeRuntime.shouldUseProductionBackend();
  const origin = services.runtimeConfig.publicOrigin;
  // Released hosted builds already have offline bundles at the unscoped paths.
  const instanceCacheScope =
    origin === HOSTED_MEMEX_PUBLIC_ORIGIN
      ? undefined
      : calculateSha256Hex(origin);
  const mobileContentScriptCache = new MobileContentScriptBackgroundLogic({
    service: services.mobileContentScript,
    errorHandling: services.errorHandling,
    storage: new MobileContentScriptStorage({
      asyncStorage: storage.asyncStorage,
      sourceFileStorage: storage.fileSystem,
      instanceScope: instanceCacheScope,
    }),
    manifestUrl: services.nativeRuntime.getMobileWebAppUrl(
      "/sidebar-runtime/manifest.json",
    ),
    appVersion: services.nativeRuntime.appVersion,
    isProduction: usesProductionBackend,
  });
  const welcomeStorage = new WelcomeStorage({
    asyncStorage: storage.asyncStorage,
  });
  const welcome = new WelcomeBackgroundLogic({
    nativeRuntime: services.nativeRuntime,
    welcomeCloud: services.welcomeCloud,
    storage: welcomeStorage,
  });

  return {
    linkSaveQueue: new LinkSaveQueueBackgroundLogic({
      storage: welcomeStorage,
      services,
    }).remoteInterface,
    savedPage: new SavedPageBackgroundLogic({
      welcomeCloud: services.welcomeCloud,
    }).remoteInterface,
    auth: new AuthBackgroundLogic({ storage: storage.nativeAuthSession })
      .remoteInterface,
    globalUI: new GlobalUIBackgroundLogic({
      shellThemeStorage: storage.shellTheme,
    }).remoteInterface,
    mobileContentScriptCache: mobileContentScriptCache.remoteInterface,
    welcome: welcome.remoteInterface,
    ...(mobileInstance && {
      mobileInstance: new MobileInstanceBackgroundLogic(mobileInstance)
        .remoteInterface,
    }),
  };
}
