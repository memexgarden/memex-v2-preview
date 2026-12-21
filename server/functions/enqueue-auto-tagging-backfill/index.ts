/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
// A static import: the compiler does not see the storage that a lazy import
// uses, and would build this function without Qdrant search.
import {
    enqueueAutoTaggingBackfill,
    enqueueAutoTaggingBackfillOptions,
} from '../_shared/vendored/server-src/features/auto-tagging/functions/enqueue-auto-tagging-backfill.ts'

const handler = createFunctionHandler(
    enqueueAutoTaggingBackfillOptions,
    enqueueAutoTaggingBackfill,
)

Deno.serve(handler)
