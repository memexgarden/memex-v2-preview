/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    processPdfEmbeddings,
    processPdfEmbeddingsOptions,
} from '../_shared/vendored/server-src/features/search/functions/process-pdf-embeddings.ts'

const handler = createFunctionHandler(
    processPdfEmbeddingsOptions,
    processPdfEmbeddings,
)

Deno.serve(handler)
