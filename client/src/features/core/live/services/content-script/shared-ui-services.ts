import { Effect } from "effect";
import type { UIServicesDeps } from "./types";
import { setupSharedServices } from "../shared";
import { AnnotationBrowserService } from "@/features/annotations/services/annotation-browser-service";
import { ContentExtractionService } from "@/features/content-extraction/services/content-extraction-service";
import { SorensenKeyboardShortcutsService } from "@/features/keyboard-shortcuts/services/sorensen-keyboard-shortcuts-service";
import { HighlightDom } from "@/features/annotations/utils/highlight-dom";
import type { AnnotationHighlightingServiceInterface } from "@/features/annotations/services/types";
import { IconsService } from "@/features/icons/services/icons-service";
import { ExtensionUninstallBridgeService } from "@/features/settings/services/extension-uninstall-bridge-service";
import { BrowserLocationService } from "@/features/settings/services/browser-location-service";
import { BrowserFileService } from "@/features/ui-environment/services/browser-file-service";
import { ClipboardService } from "@/features/ui-environment/services/clipboard-service";
import {
  fetchMobileProxiedAssetDataUri,
  getMobileProxiedAssetDataUri,
  getMobileProxiedAssetsVersion,
  shouldProxyMobileAssetUrl,
  subscribeToMobileProxiedAssets,
} from "@/features/mobile-browser/ui/mobile-asset-proxy-client";

export function buildSharedUIServices(deps: UIServicesDeps) {
  const sharedServices = setupSharedServices(deps);
  const dom = new HighlightDom(deps, sharedServices.crypto);
  let renderer: AnnotationHighlightingServiceInterface | undefined;
  async function getRenderer() {
    const { AnnotationHighlightingService } =
      await import("@/features/annotations/services/annotation-highlighting-service");
    return (renderer ??= new AnnotationHighlightingService({
      dom,
      logger: sharedServices.logger,
      loadUserBubbles: async () => {
        const [{ mountHighlightUserBubbles }, { ProfileCardTrigger }] =
          await Promise.all([
            import("@/features/annotations/ui/highlight-user-bubbles"),
            import("@/features/profile-card/ui"),
          ]);
        return {
          mountHighlightUserBubbles: (params) =>
            mountHighlightUserBubbles({
              ...params,
              ProfileCardTrigger,
            }),
        };
      },
    }));
  }
  const rendering: AnnotationHighlightingServiceInterface = {
    renderHighlights: (...args) =>
      Effect.flatMap(
        Effect.tryPromise({
          try: () => getRenderer(),
          catch: (error) => error,
        }),
        (loadedRenderer) => loadedRenderer.renderHighlights(...args),
      ),
    renderOneHighlight: (...args) =>
      Effect.flatMap(
        Effect.tryPromise({
          try: () => getRenderer(),
          catch: (error) => error,
        }),
        (loadedRenderer) => loadedRenderer.renderOneHighlight(...args),
      ),
    createHighlightSelector: (...args) =>
      Effect.flatMap(
        Effect.tryPromise({
          try: () => getRenderer(),
          catch: (error) => error,
        }),
        (loadedRenderer) => loadedRenderer.createHighlightSelector(...args),
      ),
  };
  return {
    ...sharedServices,
    annotationBrowser: new AnnotationBrowserService(),
    contentExtraction: new ContentExtractionService(deps),
    keyboardShortcuts: new SorensenKeyboardShortcutsService(deps),
    annotations: Object.assign(dom, rendering),
    icons: new IconsService({
      ...deps,
      mobileAssetProxy: {
        fetchMobileProxiedAssetDataUri,
        getMobileProxiedAssetDataUri,
        getMobileProxiedAssetsVersion,
        shouldProxyMobileAssetUrl,
        subscribeToMobileProxiedAssets,
      },
    }),
    extensionUninstallBridge: new ExtensionUninstallBridgeService({
      window: deps.window,
    }),
    browserLocation: new BrowserLocationService({ window: deps.window }),
    browserFile: new BrowserFileService({
      document: deps.document,
      createFileReader: () => new FileReader(),
      createObjectUrl: (blob) => URL.createObjectURL(blob),
      revokeObjectUrl: (objectUrl) => URL.revokeObjectURL(objectUrl),
    }),
    clipboard: new ClipboardService({
      clipboard: navigator.clipboard,
      document: deps.document,
      createClipboardItem:
        typeof ClipboardItem === "undefined"
          ? undefined
          : (data) => new ClipboardItem(data),
    }),
  };
}
