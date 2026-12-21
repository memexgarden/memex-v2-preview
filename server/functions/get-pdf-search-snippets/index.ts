/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getPdfSearchSnippets,
    getPdfSearchSnippetsOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/get-pdf-search-snippets.ts'

const handler = createFunctionHandler(
    getPdfSearchSnippetsOptions,
    getPdfSearchSnippets,
)

Deno.serve(handler)
