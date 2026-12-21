/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    shareView,
    shareViewOptions,
} from '../_shared/vendored/server-src/features/views/functions/index.ts'

const handler = createFunctionHandler(shareViewOptions, shareView)

Deno.serve(handler)
