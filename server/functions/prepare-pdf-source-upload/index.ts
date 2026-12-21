/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    preparePdfSourceUpload,
    preparePdfSourceUploadOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/prepare-pdf-source-upload.ts'

const handler = createFunctionHandler(
    preparePdfSourceUploadOptions,
    preparePdfSourceUpload,
)

Deno.serve(handler)
