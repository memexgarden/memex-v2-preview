/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    removeContentFromView,
    removeContentFromViewOptions,
} from '../_shared/vendored/server-src/features/views/functions/index.ts'

const handler = createFunctionHandler(
    removeContentFromViewOptions,
    removeContentFromView,
)

Deno.serve(handler)
