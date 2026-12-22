import type { UIServices, UIServicesDeps } from "./types";
import { VideoService } from "@/features/video/services/video-service";
import { AudioExtractionService } from "@/features/media-transcription/services/audio-extraction-service";
import { PdfSourceService } from "@/features/content-viewer/services/pdf-source-service";
import { KindleImportBridgeService } from "@/features/kindle-import/services/kindle-import-bridge-service";
import { SubstackImportBridgeService } from "@/features/substack-import/services/substack-import-bridge-service";
import { VoiceCaptureService } from "@/features/voice-input/services/voice-capture-service";
import { getFunctionsUrl, getApiUrl } from "@/features/core/utils/api-url";
import { getImportBridgeDeps } from "./import-bridge-deps";
import { buildSharedUIServices } from "./shared-ui-services";

export function setupUIServices(
  _deps: Omit<UIServicesDeps, "getServices">,
): UIServices {
  const deps: UIServicesDeps = {
    ..._deps,
    getServices: () => services,
  };
  const services = buildUIServices(deps);
  return services;
}

export function buildUIServices(deps: UIServicesDeps): UIServices {
  const sharedServices = buildSharedUIServices(deps);
  const importBridgeDeps = getImportBridgeDeps(sharedServices.webExtension);
  const fetchImpl = globalThis.fetch.bind(globalThis);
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
    kindleImportBridge: new KindleImportBridgeService(importBridgeDeps),
    substackImportBridge: new SubstackImportBridgeService(importBridgeDeps),
    voiceCapture: new VoiceCaptureService(),
  };
}
