import type { ContentScriptServices, ContentScriptServicesDeps } from "./types";
import { VideoService } from "@/features/video/services/video-service";
import { setupSharedServices } from "../shared";
import { AnnotationBrowserService } from "@/features/annotations/services/annotation-browser-service";
import { TestContentExtractionService } from "@/features/content-extraction/services/test-service";
import { KeyboardShortcutsTestService } from "@/features/keyboard-shortcuts/services/test-service";
import { AnnotationHighlightingTestService } from "@/features/annotations/services/annotation-highlighting-test-service";
import { TestIconsService } from "@/features/icons/services/test-service";
import { TwitterContentScriptLogic } from "@/features/twitter/content-script";
import { RedditContentScriptLogic } from "@/features/reddit/content-script";
import { TestAudioExtractionService } from "@/features/media-transcription/services/test-service";
import { TikTokContentScriptLogic } from "@/features/tiktok/content-script";
import { FacebookContentScriptLogic } from "@/features/facebook/content-script";
import { YoutubeShortsContentScriptLogic } from "@/features/youtube/content-script";
import { ArxivContentScriptLogic } from "@/features/arxiv/content-script";
import { XVideoSummaryContentScriptLogic } from "@/features/twitter-video-summary/content-script";
import { InstagramContentScriptLogic } from "@/features/instagram/content-script";
import { RedditHttpService } from "@/features/reddit/services/reddit-http-service";
import { TwitterVideoSummaryAssetService } from "@/features/twitter-video-summary/services/assets";
import { PdfSourceService } from "@/features/content-viewer/services/pdf-source";
import { getFunctionsUrl, getApiUrl } from "@/setup/api-url";
import { KindleImportBridgeService } from "@/features/kindle-import/services/kindle-import-bridge-service";
import { SubstackImportBridgeService } from "@/features/substack-import/services/substack-import-bridge-service";
import { ExtensionUninstallBridgeService } from "@/features/settings/services/extension-uninstall-bridge-service";
import { BrowserLocationService } from "@/features/settings/services/browser-location-service";
import { BrowserFileService } from "@/services/browser-file";
import { ClipboardService } from "../clipboard";
import {
  createSiteLogicLifecycle,
  getSiteLogics,
  type SiteLogicLifecycle,
} from "./site-logic-lifecycle";
import { getImportBridgeDeps } from "./import-bridge-deps";
import { VoiceCaptureService } from "@/features/voice-input/services/voice-capture";

/** A test that needs the listeners of the site logic calls `siteLogics`. */
export function setupContentScriptTestServices(
  _deps: Omit<ContentScriptServicesDeps, "getServices">,
): ContentScriptServices & { siteLogics: SiteLogicLifecycle } {
  const deps: ContentScriptServicesDeps = {
    ..._deps,
    getServices: () => services,
  };

  const sharedServices = setupSharedServices(deps);
  const importBridgeDeps = getImportBridgeDeps(sharedServices.webExtension);
  const fetchImpl = globalThis.fetch.bind(globalThis);
  const services: ContentScriptServices = {
    ...sharedServices,
    annotationBrowser: new AnnotationBrowserService(),
    icons: new TestIconsService(),
    video: new VideoService(),
    twitter: new TwitterContentScriptLogic(deps),
    xVideoSummary: new XVideoSummaryContentScriptLogic({
      ...deps,
      assetService: new TwitterVideoSummaryAssetService({ fetch: fetchImpl }),
      supportsCss: (condition) => CSS.supports(condition),
    }),
    reddit: new RedditContentScriptLogic({
      document: deps.document,
      bgModules: deps.bgModules,
      redditHttp: new RedditHttpService({ fetch: fetchImpl }),
    }),
    pdfSource: new PdfSourceService({
      fetch: fetchImpl,
      functionsUrl: getFunctionsUrl(),
      apiUrl: getApiUrl(),
    }),
    tiktok: new TikTokContentScriptLogic(deps),
    facebook: new FacebookContentScriptLogic(deps),
    youtubeShorts: new YoutubeShortsContentScriptLogic(deps),
    instagram: new InstagramContentScriptLogic(deps),
    arxiv: new ArxivContentScriptLogic(deps),
    contentExtraction: new TestContentExtractionService(),
    keyboardShortcuts: new KeyboardShortcutsTestService(deps),
    annotations: new AnnotationHighlightingTestService(),
    audioExtraction: new TestAudioExtractionService(),
    kindleImportBridge: new KindleImportBridgeService(importBridgeDeps),
    substackImportBridge: new SubstackImportBridgeService(importBridgeDeps),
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
      clipboard: globalThis.navigator?.clipboard,
      document: deps.document,
      createClipboardItem:
        typeof ClipboardItem === "undefined"
          ? undefined
          : (data) => new ClipboardItem(data),
    }),
    voiceCapture: new VoiceCaptureService(),
  };

  return Object.assign(services, {
    siteLogics: createSiteLogicLifecycle({
      getLogics: () => getSiteLogics(services),
    }),
  });
}
