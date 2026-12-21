/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
// A static import: the compiler does not see the storage that a lazy import
// uses, and would build this function without Qdrant search.
import {
    sweepAutoTaggingBackfill,
    sweepAutoTaggingBackfillOptions,
} from '../_shared/vendored/server-src/features/auto-tagging/functions/sweep-auto-tagging-backfill.ts'

const handler = createFunctionHandler(
    sweepAutoTaggingBackfillOptions,
    sweepAutoTaggingBackfill,
)

Deno.serve(handler)
