/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    enrichKindleClippingsBooks,
    enrichKindleClippingsBooksOptions,
} from '../_shared/vendored/server-src/features/kindle-clippings/functions/enrich-kindle-clippings-books.ts'

const handler = createFunctionHandler(
    enrichKindleClippingsBooksOptions,
    enrichKindleClippingsBooks,
)

Deno.serve(handler)
