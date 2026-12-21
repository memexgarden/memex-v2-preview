/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    patchContentEntityMetadata,
    patchContentEntityMetadataOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/patch-content-entity-metadata.ts'

const handler = createFunctionHandler(
    patchContentEntityMetadataOptions,
    patchContentEntityMetadata,
)

Deno.serve(handler)
