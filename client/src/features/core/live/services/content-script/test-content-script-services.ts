import type { ContentScriptServices, ContentScriptServicesDeps } from "./types";
import { createSessionAccountReader } from "@/features/core/utils/save-account";
import { VideoService } from "@/features/video/services/video-service";
import { setupSharedServices } from "../shared";
import { AnnotationBrowserService } from "@/features/annotations/services/annotation-browser-service";
import { TestContentExtractionService } from "@/features/content-extraction/services/test-service";
import { KeyboardShortcutsTestService } from "@/features/keyboard-shortcuts/services/test-service";
import { AnnotationHighlightingTestService } from "@/features/annotations/services/annotation-highlighting-test-service";
import { TestIconsService } from "@/features/icons/services/test-service";
import { TwitterContentScriptLogic } from "@/features/twitter/ui/twitter-content-script-logic";
import { RedditContentScriptLogic } from "@/features/reddit/ui/reddit-content-script-logic";
import { TestAudioExtractionService } from "@/features/media-transcription/services/test-service";
import { TikTokContentScriptLogic } from "@/features/tiktok/ui/tiktok-content-script-logic";
import { FacebookContentScriptLogic } from "@/features/facebook/ui/facebook-content-script-logic";
import { YoutubeShortsContentScriptLogic } from "@/features/youtube/ui/youtube-shorts-content-script-logic";
import { ArxivContentScriptLogic } from "@/features/arxiv/ui/arxiv-content-script-logic";
import { XVideoSummaryContentScriptLogic } from "@/features/twitter-video-summary/ui/x-video-summary-content-script-logic";
import { InstagramContentScriptLogic } from "@/features/instagram/ui/instagram-content-script-logic";
import { RedditHttpService } from "@/features/reddit/services/reddit-http-service";
import { TwitterVideoSummaryAssetService } from "@/features/twitter-video-summary/services/twitter-video-summary-asset-service";
import { PdfSourceService } from "@/features/content-viewer/services/pdf-source-service";
import { getFunctionsUrl, getApiUrl } from "@/features/core/utils/api-url";
import { KindleImportBridgeService } from "@/features/kindle-import/services/kindle-import-bridge-service";
import { ExtensionUninstallBridgeService } from "@/features/settings/services/extension-uninstall-bridge-service";
import { BrowserLocationService } from "@/features/settings/services/browser-location-service";
import { BrowserFileService } from "@/features/ui-environment/services/browser-file-service";
import { ClipboardService } from "@/features/ui-environment/services/clipboard-service";
import {
  createSiteLogicLifecycle,
  getSiteLogics,
  type SiteLogicLifecycle,
} from "./site-logic-lifecycle";
import { getImportBridgeDeps } from "./import-bridge-deps";
import { VoiceCaptureService } from "@/features/voice-input/services/voice-capture-service";

/** A test that needs the listeners of the site logic calls `siteLogics`. */
export function setupContentScriptTestServices(
  _deps: Omit<ContentScriptServicesDeps, "getServices" | "readSaveAccount"> &
    Partial<Pick<ContentScriptServicesDeps, "readSaveAccount">>,
): ContentScriptServices & { siteLogics: SiteLogicLifecycle } {
  const deps: ContentScriptServicesDeps = {
    readSaveAccount: createSessionAccountReader(_deps.bgModules.auth),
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
      services: { webExtension: sharedServices.webExtension },
      assetService: new TwitterVideoSummaryAssetService({ fetch: fetchImpl }),
      supportsCss: (condition) => CSS.supports(condition),
    }),
    reddit: new RedditContentScriptLogic({
      document: deps.document,
      bgModules: deps.bgModules,
      readSaveAccount: deps.readSaveAccount,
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
