/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getPdfViewerSource,
    getPdfViewerSourceOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/get-pdf-viewer-source.ts'

const handler = createFunctionHandler(
    getPdfViewerSourceOptions,
    getPdfViewerSource,
)

Deno.serve(handler)
