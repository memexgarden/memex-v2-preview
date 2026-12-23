import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import { createPageHelperBackgroundModules } from "./background-modules";
import { PageHelperBrowserService } from "@/features/in-page-ui/services/page-helper-browser-service";
import { PageHelperInstagramPreferenceStorage } from "@/features/in-page-ui/storage/page-helper-instagram-preference-storage";
import type { RpcTransport } from "@/features/web-extension-rpc/utils/web-extension-rpc";

export function createPageHelperBackground(params: {
  transport: RpcTransport;
  errorHandling: ErrorHandlingServiceInterface;
  window: Window;
}): BackgroundModuleRemoteInterfaces {
  const { transport, errorHandling, window: pageWindow } = params;
  return createPageHelperBackgroundModules({
    transport,
    errorHandling,
    browser: new PageHelperBrowserService({ pageWindow }),
    instagramPreference: new PageHelperInstagramPreferenceStorage({
      getStorage: () => pageWindow.localStorage,
    }),
  });
}
