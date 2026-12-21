/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    analyzeImageContent,
    analyzeImageContentOptions,
} from '../_shared/vendored/server-src/features/images/functions/analyze-image-content.ts'

const handler = createFunctionHandler(
    analyzeImageContentOptions,
    analyzeImageContent,
)

Deno.serve(handler)
