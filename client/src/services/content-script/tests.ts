import type { ContentScriptServices, ContentScriptServicesDeps } from './types'
import { VideoService } from '@/features/video/services/video-service'
import { setupSharedServices } from '../shared'
import { AnnotationBrowserService } from '@/features/annotations/services/annotation-browser-service'
import { TestContentExtractionService } from '@/features/content-extraction/services/test-service'
import { KeyboardShortcutsTestService } from '@/features/keyboard-shortcuts/services/test-service'
import { AnnotationHighlightingTestService } from '@/features/annotations/services/annotation-highlighting-test-service'
import { TestIconsService } from '@/features/icons/services/test-service'
import { TwitterContentScriptLogic } from '@/features/twitter/content-script'
import { RedditContentScriptLogic } from '@/features/reddit/content-script'
import { TestAudioExtractionService } from '@/features/media-transcription/services/test-service'
import { TikTokContentScriptLogic } from '@/features/tiktok/content-script'
import { FacebookContentScriptLogic } from '@/features/facebook/content-script'
import { YoutubeShortsContentScriptLogic } from '@/features/youtube/content-script'
import { ArxivContentScriptLogic } from '@/features/arxiv/content-script'
import { XVideoSummaryContentScriptLogic } from '@/features/twitter-video-summary/content-script'
import { InstagramContentScriptLogic } from '@/features/instagram/content-script'
import { RedditHttpService } from '@/features/reddit/services/http'
import { TwitterVideoSummaryAssetService } from '@/features/twitter-video-summary/services/assets'
import { PdfSourceService } from '@/features/content-viewer/services/pdf-source'
import { getFunctionsUrl, getApiUrl } from '@/setup/api-url'
import { KindleImportBridgeService } from '@/features/kindle-import/services/import-bridge'
import { SubstackImportBridgeService } from '@/features/substack-import/services/import-bridge'
import { ExtensionUninstallBridgeService } from '@/features/settings/services/extension-uninstall-bridge-service'
import { BrowserLocationService } from '@/features/settings/services/browser-location-service'
import { BrowserFileService } from '@/services/browser-file'
import { ClipboardService } from '../clipboard'
import { VoiceCaptureService } from '@/features/voice-input/services/voice-capture'

export function setupContentScriptTestServices(
    _deps: Omit<ContentScriptServicesDeps, 'getServices'>,
): ContentScriptServices {
    const deps: ContentScriptServicesDeps = {
        ..._deps,
        getServices: () => services,
    }

    const sharedServices = setupSharedServices(deps)
    const fetchImpl = globalThis.fetch.bind(globalThis)
    const services: ContentScriptServices = {
        ...sharedServices,
        annotationBrowser: new AnnotationBrowserService(),
        icons: new TestIconsService(),
        video: new VideoService(),
        twitter: new TwitterContentScriptLogic(deps),
        xVideoSummary: new XVideoSummaryContentScriptLogic(
            deps,
            new TwitterVideoSummaryAssetService({ fetch: fetchImpl }),
        ),
        reddit: new RedditContentScriptLogic(
            deps,
            new RedditHttpService(fetchImpl),
        ),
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
        kindleImportBridge: new KindleImportBridgeService({
            webExtension: sharedServices.webExtension,
        }),
        substackImportBridge: new SubstackImportBridgeService({
            webExtension: sharedServices.webExtension,
        }),
        extensionUninstallBridge: new ExtensionUninstallBridgeService(
            deps.window,
        ),
        browserLocation: new BrowserLocationService(deps.window),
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
                typeof ClipboardItem === 'undefined'
                    ? undefined
                    : (data) => new ClipboardItem(data),
        }),
        voiceCapture: new VoiceCaptureService(),
    }

    return services
}
