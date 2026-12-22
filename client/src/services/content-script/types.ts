import type { VideoService } from "@/features/video/types";
import type { RedditContentScriptLogic } from "@/features/reddit/content-script";
import type { ContentExtractionServiceInterface } from "@/features/content-extraction/services/types";
import type { KeyboardShortcutsServiceInterface } from "@/features/keyboard-shortcuts/types";
import type {
  AnnotationBrowserServiceInterface,
  AnnotationHighlightingServiceInterface,
} from "@/features/annotations/services/types";
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import type { SharedServices } from "../shared/types";
import type { IconsServiceInterface } from "@/features/icons/services";
import type { TwitterContentScriptLogic } from "@/features/twitter/content-script";
import type { AudioExtractionServiceInterface } from "@/features/media-transcription/services/types";
import type { TikTokContentScriptLogic } from "@/features/tiktok/content-script";
import type { FacebookContentScriptLogic } from "@/features/facebook/content-script";
import type { YoutubeShortsContentScriptLogic } from "@/features/youtube/content-script";
import type { ArxivContentScriptLogic } from "@/features/arxiv/content-script";
import type { XVideoSummaryContentScriptLogic } from "@/features/twitter-video-summary/content-script";
import type { LinkedInContentScriptLogic } from "@/features/linkedin/content-script";
import type { InstagramContentScriptLogic } from "@/features/instagram/content-script";
import type { PdfSourceServiceInterface } from "@/features/content-viewer/services/types";
import type { KindleImportBridgeServiceInterface } from "@/features/kindle-import/services/types";
import type { SubstackImportBridgeServiceInterface } from "@/features/substack-import/services/types";
import type {
  BrowserLocationServiceInterface,
  ExtensionUninstallBridgeServiceInterface,
} from "@/features/settings/services/types";
import type { BrowserFileServiceInterface } from "@/services/browser-file";
import type { ClipboardServiceInterface } from "../clipboard";
import type { VoiceCaptureServiceInterface } from "@/features/voice-input/types";
import type { ClientRuntimeConfig } from "../shared/runtime-config";

/** The services every UI runtime uses, the web app included. */
export type UIServices = SharedServices & {
  video: VideoService;
  pdfSource: PdfSourceServiceInterface;
  contentExtraction: ContentExtractionServiceInterface;
  keyboardShortcuts: KeyboardShortcutsServiceInterface;
  annotations: AnnotationHighlightingServiceInterface;
  annotationBrowser: AnnotationBrowserServiceInterface;
  icons: IconsServiceInterface;
  audioExtraction: AudioExtractionServiceInterface;
  kindleImportBridge: KindleImportBridgeServiceInterface;
  substackImportBridge: SubstackImportBridgeServiceInterface;
  extensionUninstallBridge: ExtensionUninstallBridgeServiceInterface;
  browserLocation: BrowserLocationServiceInterface;
  browserFile: BrowserFileServiceInterface;
  clipboard: ClipboardServiceInterface;
  voiceCapture: VoiceCaptureServiceInterface;
};

/** Third-party site logic for the extension and standalone in-page runtimes. */
export type SiteContentScriptServices = {
  twitter: TwitterContentScriptLogic;
  // The X video summary, TikTok, arXiv and LinkedIn logic: the in-page
  // runtimes build each only on its own site.
  xVideoSummary?: XVideoSummaryContentScriptLogic;
  reddit: RedditContentScriptLogic;
  tiktok?: TikTokContentScriptLogic;
  facebook: FacebookContentScriptLogic;
  youtubeShorts: YoutubeShortsContentScriptLogic;
  instagram: InstagramContentScriptLogic;
  arxiv?: ArxivContentScriptLogic;
  linkedin?: LinkedInContentScriptLogic;
};

export type ContentScriptServices = UIServices & SiteContentScriptServices;

export interface UIServicesDeps {
  window: Window;
  document: Document;
  webExtAPIs: typeof chrome;
  bgModules: BackgroundModuleRemoteInterfaces;
  runtimeConfig: ClientRuntimeConfig;
  inlineIcons?: Record<string, string>;
  /** For a runtime that already has one, such as the web app. */
  adminUpdate?: SharedServices["adminUpdate"];
  getServices(): UIServices;
}

export interface ContentScriptServicesDeps extends Omit<
  UIServicesDeps,
  "getServices"
> {
  getServices(): ContentScriptServices;
}
