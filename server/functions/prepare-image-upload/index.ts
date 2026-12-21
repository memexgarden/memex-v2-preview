/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    prepareImageUpload,
    prepareImageUploadOptions,
} from '../_shared/vendored/server-src/features/images/functions/prepare-image-upload.ts'

const handler = createFunctionHandler(
    prepareImageUploadOptions,
    prepareImageUpload,
)

Deno.serve(handler)
