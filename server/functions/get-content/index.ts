/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getContent,
    getContentOptions,
} from '../_shared/vendored/server-src/features/content-api/functions/get-content.ts'

const handler = createFunctionHandler(getContentOptions, getContent)

Deno.serve(handler)
