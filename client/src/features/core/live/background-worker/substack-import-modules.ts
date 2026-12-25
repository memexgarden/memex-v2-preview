import { SubstackImportBackgroundLogic } from "@/features/substack-import/logic/substack-import-background-logic";
import { SubstackImportBrowserService } from "@/features/substack-import/services/substack-import-browser-service";
import { SubstackImportHttpService } from "@/features/substack-import/services/substack-import-http-service";
import { isExtensionCommandBridgeSender } from "@/features/web-extension-api/utils/command-bridge";
import type { BackgroundModuleDeps } from "./common";

export function setupSubstackImportBackground(deps: BackgroundModuleDeps) {
  return new SubstackImportBackgroundLogic({
    services: deps.services,
    loadParser: () => import("@/features/substack2markdown/utils/browser"),
    browserService: new SubstackImportBrowserService({
      webExtension: deps.webExtAPIs,
      wakeMessages: deps.wakeEvents?.messages,
      isTrustedSender: (sender) =>
        isExtensionCommandBridgeSender(sender, deps.webExtAPIs.runtime.id),
    }),
    httpService: new SubstackImportHttpService({
      fetch: globalThis.fetch.bind(globalThis),
    }),
  });
}
