/// <reference lib="deno.ns" />
import {
    createFunctionHandler,
    type WrapperDeps,
    type WrapperOptions,
} from '../_shared/wrapper.ts'
import { createObjectStorageService } from '../_shared/vendored/server-src/services/object-storage.ts'
import { backgroundWorkerServiceAuth } from '../_shared/vendored/server-src/functions/background-worker-service-auth.ts'
import {
    buildStoragePrefix,
    normalizeDpi,
    normalizeMaxPages,
    normalizePageNumbers,
    normalizePdfPath,
    PdfScreenshotLogic,
    resolvePdfSourceWithService,
} from './logic.ts'
import { MupdfService, PdfSourceService } from './services.ts'
import { PdfScreenshotStorage } from './storage.ts'
import type { PdfScreenshotInput, PdfScreenshotOutput } from './types.ts'

export {
    buildStoragePrefix,
    normalizeDpi,
    normalizeMaxPages,
    normalizePageNumbers,
    normalizePdfPath,
}

const options: WrapperOptions = {
    serviceAuth: backgroundWorkerServiceAuth,
}

function createPdfSourceService(): PdfSourceService {
    return new PdfSourceService(Deno.readFile.bind(Deno))
}

export function resolvePdfSource(
    input: Pick<PdfScreenshotInput, 'pdfPath' | 'pdfBase64'>,
): Promise<{ source: string; bytes: Uint8Array }> {
    return resolvePdfSourceWithService(input, createPdfSourceService())
}

async function screenshotPdf(
    input: PdfScreenshotInput,
    _deps: WrapperDeps,
): Promise<PdfScreenshotOutput> {
    const logic = new PdfScreenshotLogic(
        new PdfScreenshotStorage(createObjectStorageService(fetch)),
        createPdfSourceService(),
        new MupdfService(),
    )
    return logic.execute(input)
}

const handler = createFunctionHandler(options, screenshotPdf)

Deno.serve(handler)
