import { Effect } from "effect";
import type {
  UIServices,
  UIServicesDeps,
} from "@/features/core/live/services/content-script/types";
import { buildSharedUIServices } from "@/features/core/live/services/content-script/shared-ui-services";
import { getImportBridgeDeps } from "@/features/core/live/services/content-script/import-bridge-deps";
import { getFunctionsUrl, getApiUrl } from "@/features/core/utils/api-url";
import type { VoiceCaptureServiceInterface } from "@/features/voice-input/types";

function loadOnce<T>(factory: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => {
    if (!pending) {
      const next = factory().catch((error) => {
        if (pending === next) {
          pending = undefined;
        }
        throw error;
      });
      pending = next;
    }
    return pending;
  };
}

export function setupWebUIServices(
  input: Omit<UIServicesDeps, "getServices">,
): UIServices {
  const deps: UIServicesDeps = { ...input, getServices: () => services };
  const shared = buildSharedUIServices(deps);
  const bridgeDeps = getImportBridgeDeps(shared.webExtension);
  const video = loadOnce(async () => {
    const { VideoService } =
      await import("@/features/video/services/video-service");
    return new VideoService();
  });
  const pdf = loadOnce(async () => {
    const { PdfSourceService } =
      await import("@/features/content-viewer/services/pdf-source-service");
    return new PdfSourceService({
      fetch: globalThis.fetch.bind(globalThis),
      functionsUrl: getFunctionsUrl(),
      apiUrl: getApiUrl(),
    });
  });
  const audio = loadOnce(async () => {
    const { AudioExtractionService } =
      await import("@/features/media-transcription/services/audio-extraction-service");
    return new AudioExtractionService({
      bgModules: deps.bgModules,
      logger: shared.logger,
    });
  });
  const kindle = loadOnce(async () => {
    const { KindleImportBridgeService } =
      await import("@/features/kindle-import/services/kindle-import-bridge-service");
    return new KindleImportBridgeService(bridgeDeps);
  });
  const substack = loadOnce(async () => {
    const { SubstackImportBridgeService } =
      await import("@/features/substack-import/services/substack-import-bridge-service");
    return new SubstackImportBridgeService(bridgeDeps);
  });
  let recorder: VoiceCaptureServiceInterface | undefined;
  let releaseGeneration = 0;
  const voice = loadOnce(async () => {
    const { VoiceCaptureService } =
      await import("@/features/voice-input/services/voice-capture-service");
    recorder = new VoiceCaptureService();
    return recorder;
  });
  const services: UIServices = {
    ...shared,
    video: {
      createYoutubeIframeApiPlayer: async (input) =>
        (await video()).createYoutubeIframeApiPlayer(input),
      findVideoPlayers: async () => (await video()).findVideoPlayers(),
      findFirstVideoPlayer: async () => (await video()).findFirstVideoPlayer(),
      findNativeVideoPlayerByPosterUrl: async (url) =>
        (await video()).findNativeVideoPlayerByPosterUrl(url),
    },
    pdfSource: {
      fetchPdfSource: (url, signal) =>
        Effect.gen(function* () {
          const service = yield* Effect.tryPromise({
            try: pdf,
            catch: (error) => error,
          });
          return yield* service.fetchPdfSource(url, signal);
        }),
    },
    audioExtraction: {
      getServerTranscriptionUrl: (...args) =>
        Effect.gen(function* () {
          const service = yield* Effect.tryPromise({
            try: () => audio(),
            catch: (error) => error,
          });
          return yield* service.getServerTranscriptionUrl(...args);
        }),
      extractAudioFromVideo: (...args) =>
        Effect.gen(function* () {
          if (args[1]?.signal?.aborted)
            return yield* Effect.fail(args[1].signal.reason);
          const service = yield* Effect.tryPromise({
            try: () => audio(),
            catch: (error) => error,
          });
          return yield* service.extractAudioFromVideo(...args);
        }),
    },
    kindleImportBridge: {
      canUseDirectExtensionRuntime: () => false,
      sendStartLoginCommand: (input) =>
        Effect.tryPromise({
          try: () => kindle(),
          catch: (error) => error as Error,
        }).pipe(
          Effect.flatMap((service) => service.sendStartLoginCommand(input)),
        ),
      sendForceSyncCommand: (input) =>
        Effect.tryPromise({
          try: () => kindle(),
          catch: (error) => error as Error,
        }).pipe(
          Effect.flatMap((service) => service.sendForceSyncCommand(input)),
        ),
    },
    substackImportBridge: {
      canUseDirectExtensionRuntime: () => false,
      sendStartImportCommand: (input) =>
        Effect.tryPromise({
          try: () => substack(),
          catch: (error) => error as Error,
        }).pipe(
          Effect.flatMap((service) => service.sendStartImportCommand(input)),
        ),
    },
    voiceCapture: {
      hasMicrophoneAccess: () => navigator.mediaDevices?.getUserMedia != null,
      hasRecordingSupport: () => typeof MediaRecorder !== "undefined",
      start: (params) =>
        Effect.gen(function* () {
          if (params.signal?.aborted)
            return yield* Effect.fail(params.signal.reason);
          const generation = releaseGeneration;
          const service = yield* Effect.tryPromise({
            try: () => voice(),
            catch: (error) => error,
          });
          if (generation !== releaseGeneration) {
            return yield* Effect.fail(
              new DOMException("Recording was canceled.", "AbortError"),
            );
          }
          yield* service.start(params);
        }),
      stop: () =>
        Effect.tryPromise({
          try: () => voice(),
          catch: (error) => error,
        }).pipe(Effect.flatMap((service) => service.stop())),
      release() {
        releaseGeneration++;
        recorder?.release();
      },
    },
  };
  return services;
}
