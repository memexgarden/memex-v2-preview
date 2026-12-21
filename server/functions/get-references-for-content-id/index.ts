/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getReferencesForContentId,
    getContentReferencesOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/get-content-references.ts'

const handler = createFunctionHandler(
    getContentReferencesOptions,
    getReferencesForContentId,
)

Deno.serve(handler)
