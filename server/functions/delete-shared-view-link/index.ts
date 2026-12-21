/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    deleteSharedViewLink,
    deleteSharedViewLinkOptions,
} from '../_shared/vendored/server-src/features/views/functions/index.ts'

const handler = createFunctionHandler(
    deleteSharedViewLinkOptions,
    deleteSharedViewLink,
)

Deno.serve(handler)
