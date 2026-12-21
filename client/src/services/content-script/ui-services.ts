import type { UIServices, UIServicesDeps } from './types'
import { VideoService } from '@/features/video/services/video-service'
import { AudioExtractionService } from '@/features/media-transcription/services'
import { PdfSourceService } from '@/features/content-viewer/services/pdf-source-service'
import { KindleImportBridgeService } from '@/features/kindle-import/services/import-bridge'
import { SubstackImportBridgeService } from '@/features/substack-import/services/substack-import-bridge-service'
import { VoiceCaptureService } from '@/features/voice-input/services'
import { getFunctionsUrl, getApiUrl } from '@/setup/api-url'
import { buildSharedUIServices } from './shared-ui-services'

export function setupUIServices(
    _deps: Omit<UIServicesDeps, 'getServices'>,
): UIServices {
    const deps: UIServicesDeps = {
        ..._deps,
        getServices: () => services,
    }
    const services = buildUIServices(deps)
    return services
}

export function buildUIServices(deps: UIServicesDeps): UIServices {
    const sharedServices = buildSharedUIServices(deps)
    const fetchImpl = globalThis.fetch.bind(globalThis)
    return {
        ...sharedServices,
        video: new VideoService(),
        pdfSource: new PdfSourceService({
            fetch: fetchImpl,
            functionsUrl: getFunctionsUrl(),
            apiUrl: getApiUrl(),
        }),
        audioExtraction: new AudioExtractionService({
            bgModules: deps.bgModules,
            logger: sharedServices.logger,
        }),
        kindleImportBridge: new KindleImportBridgeService({
            webExtension: sharedServices.webExtension,
        }),
        substackImportBridge: new SubstackImportBridgeService({
            webExtension: sharedServices.webExtension,
        }),
        voiceCapture: new VoiceCaptureService(),
    }
}
