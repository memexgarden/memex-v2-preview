/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
// A static import: the compiler does not see the storage that a lazy import
// uses, and would build this function without Qdrant search.
import {
    getAutoTaggingBackfillEstimate,
    getAutoTaggingBackfillEstimateOptions,
} from '../_shared/vendored/server-src/features/auto-tagging/functions/get-auto-tagging-backfill-estimate.ts'

const handler = createFunctionHandler(
    getAutoTaggingBackfillEstimateOptions,
    getAutoTaggingBackfillEstimate,
)

Deno.serve(handler)
