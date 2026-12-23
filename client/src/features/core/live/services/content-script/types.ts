import type { VideoService } from "@/features/video/types";
import type { RedditContentScriptLogic } from "@/features/reddit/ui/reddit-content-script-logic";
import type { ContentExtractionServiceInterface } from "@/features/content-extraction/services/types";
import type { KeyboardShortcutsServiceInterface } from "@/features/keyboard-shortcuts/types";
import type {
  AnnotationBrowserServiceInterface,
  AnnotationsServiceInterface,
} from "@/features/annotations/services/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { SharedServices } from "../shared/types";
import type { IconsServiceInterface } from "@/features/icons/services/icons-service";
import type { TwitterContentScriptLogic } from "@/features/twitter/ui/twitter-content-script-logic";
import type { AudioExtractionServiceInterface } from "@/features/media-transcription/services/types";
import type { TikTokContentScriptLogic } from "@/features/tiktok/ui/tiktok-content-script-logic";
import type { FacebookContentScriptLogic } from "@/features/facebook/ui/facebook-content-script-logic";
import type { YoutubeShortsContentScriptLogic } from "@/features/youtube/ui/youtube-shorts-content-script-logic";
import type { ArxivContentScriptLogic } from "@/features/arxiv/ui/arxiv-content-script-logic";
import type { XVideoSummaryContentScriptLogic } from "@/features/twitter-video-summary/ui/x-video-summary-content-script-logic";
import type { LinkedInContentScriptLogic } from "@/features/linkedin/ui/linkedin-content-script-logic";
import type { InstagramContentScriptLogic } from "@/features/instagram/ui/instagram-content-script-logic";
import type { PdfSourceServiceInterface } from "@/features/content-viewer/services/types";
import type { KindleImportBridgeServiceInterface } from "@/features/kindle-import/services/types";
import type { SubstackImportBridgeServiceInterface } from "@/features/substack-import/services/types";
import type {
  BrowserLocationServiceInterface,
  ExtensionUninstallBridgeServiceInterface,
} from "@/features/settings/services/types";
import type {
  BrowserFileServiceInterface,
  ClipboardServiceInterface,
} from "@/features/ui-environment/services/types";
import type { VoiceCaptureServiceInterface } from "@/features/voice-input/types";
import type { ClientRuntimeConfig } from "../../create-app-runtime-config";

/** The services every UI runtime uses, the web app included. */
export type UIServices = SharedServices & {
  video: VideoService;
  pdfSource: PdfSourceServiceInterface;
  contentExtraction: ContentExtractionServiceInterface;
  keyboardShortcuts: KeyboardShortcutsServiceInterface;
  annotations: AnnotationsServiceInterface;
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
