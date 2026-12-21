import type {
    UIServices,
    UIServicesDeps,
} from '@/services/content-script/types'
import { buildSharedUIServices } from '@/services/content-script/shared-ui-services'
import { getFunctionsUrl, getApiUrl } from '@/setup/api-url'
import type { VoiceCaptureServiceInterface } from '@/features/voice-input/services'

function loadOnce<T>(factory: () => Promise<T>) {
    let pending: Promise<T> | undefined
    return () => {
        if (!pending) {
            const next = factory().catch((error) => {
                if (pending === next) {
                    pending = undefined
                }
                throw error
            })
            pending = next
        }
        return pending
    }
}

export function setupWebUIServices(
    input: Omit<UIServicesDeps, 'getServices'>,
): UIServices {
    const deps: UIServicesDeps = { ...input, getServices: () => services }
    const shared = buildSharedUIServices(deps)
    const bridgeDeps = { webExtension: shared.webExtension }
    const video = loadOnce(async () => {
        const { VideoService } =
            await import('@/features/video/services/video-service')
        return new VideoService()
    })
    const pdf = loadOnce(async () => {
        const { PdfSourceService } =
            await import('@/features/content-viewer/services/pdf-source-service')
        return new PdfSourceService({
            fetch: globalThis.fetch.bind(globalThis),
            functionsUrl: getFunctionsUrl(),
            apiUrl: getApiUrl(),
        })
    })
    const audio = loadOnce(async () => {
        const { AudioExtractionService } =
            await import('@/features/media-transcription/services')
        return new AudioExtractionService({
            bgModules: deps.bgModules,
            logger: shared.logger,
        })
    })
    const kindle = loadOnce(async () => {
        const { KindleImportBridgeService } =
            await import('@/features/kindle-import/services/import-bridge')
        return new KindleImportBridgeService(bridgeDeps)
    })
    const substack = loadOnce(async () => {
        const { SubstackImportBridgeService } =
            await import('@/features/substack-import/services/substack-import-bridge-service')
        return new SubstackImportBridgeService(bridgeDeps)
    })
    let recorder: VoiceCaptureServiceInterface | undefined
    let releaseGeneration = 0
    const voice = loadOnce(async () => {
        const { VoiceCaptureService } =
            await import('@/features/voice-input/services')
        recorder = new VoiceCaptureService()
        return recorder
    })
    const services: UIServices = {
        ...shared,
        video: {
            createYoutubeIframeApiPlayer: async (input) =>
                (await video()).createYoutubeIframeApiPlayer(input),
            findVideoPlayers: async () => (await video()).findVideoPlayers(),
            findFirstVideoPlayer: async () =>
                (await video()).findFirstVideoPlayer(),
            findNativeVideoPlayerByPosterUrl: async (url) =>
                (await video()).findNativeVideoPlayerByPosterUrl(url),
        },
        pdfSource: {
            fetchPdfSource: async (url) => (await pdf()).fetchPdfSource(url),
        },
        audioExtraction: {
            getServerTranscriptionUrl: async (...args) =>
                (await audio()).getServerTranscriptionUrl(...args),
            extractAudioFromVideo: async (element) =>
                (await audio()).extractAudioFromVideo(element),
        },
        kindleImportBridge: {
            canUseDirectExtensionRuntime: () => false,
            sendStartLoginCommand: async (input) =>
                (await kindle()).sendStartLoginCommand(input),
            sendForceSyncCommand: async (input) =>
                (await kindle()).sendForceSyncCommand(input),
        },
        substackImportBridge: {
            canUseDirectExtensionRuntime: () => false,
            sendStartImportCommand: async (input) =>
                (await substack()).sendStartImportCommand(input),
        },
        voiceCapture: {
            hasMicrophoneAccess: () =>
                navigator.mediaDevices?.getUserMedia != null,
            hasRecordingSupport: () => typeof MediaRecorder !== 'undefined',
            async start(params) {
                const generation = releaseGeneration
                const service = await voice()
                if (generation !== releaseGeneration) {
                    throw new DOMException(
                        'Recording was canceled.',
                        'AbortError',
                    )
                }
                await service.start(params)
            },
            stop: async () => (await voice()).stop(),
            release() {
                releaseGeneration++
                recorder?.release()
            },
        },
    }
    return services
}
