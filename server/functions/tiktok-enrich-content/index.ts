/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    enrichTiktokContent,
    enrichTiktokContentOptions,
} from '../_shared/vendored/server-src/features/tiktok/functions/enrich-tiktok-content.ts'

const handler = createFunctionHandler(
    enrichTiktokContentOptions,
    enrichTiktokContent,
)

Deno.serve(handler)
