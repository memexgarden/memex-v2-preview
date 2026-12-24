import { readFile } from "node:fs/promises";
import type { Effect } from "effect";
import {
  createFunctionHandler,
  type WrapperDeps,
  type WrapperOptions,
} from "../_shared/wrapper.ts";
import { createObjectStorageService } from "~/features/core/live/object-storage.ts";
import { backgroundWorkerServiceAuth } from "~/features/core/utils/background-worker-service-auth.ts";
import {
  buildStoragePrefix,
  normalizeDpi,
  normalizeMaxPages,
  normalizePageNumbers,
  normalizePdfPath,
  PdfScreenshotLogic,
  resolvePdfSourceWithService,
} from "./logic.ts";
import { MupdfService, PdfSourceService } from "./services.ts";
import { PdfScreenshotStorage } from "./storage.ts";
import type { PdfScreenshotInput, PdfScreenshotOutput } from "./types.ts";

export {
  buildStoragePrefix,
  normalizeDpi,
  normalizeMaxPages,
  normalizePageNumbers,
  normalizePdfPath,
};

const options: WrapperOptions = {
  serviceAuth: backgroundWorkerServiceAuth,
};

function createPdfSourceService(): PdfSourceService {
  return new PdfSourceService((path) => readFile(path));
}

export function resolvePdfSource(
  input: Pick<PdfScreenshotInput, "pdfPath" | "pdfBase64">,
): Promise<{ source: string; bytes: Uint8Array }> {
  return resolvePdfSourceWithService(input, createPdfSourceService());
}

function screenshotPdf(
  input: PdfScreenshotInput,
  { services }: WrapperDeps,
): Effect.Effect<PdfScreenshotOutput, unknown> {
  const logic = new PdfScreenshotLogic(
    new PdfScreenshotStorage(
      createObjectStorageService({ logger: services.logger, fetch }),
    ),
    createPdfSourceService(),
    new MupdfService(),
  );
  return logic.execute(input);
}

const handler = createFunctionHandler(options, screenshotPdf);

export default handler;
