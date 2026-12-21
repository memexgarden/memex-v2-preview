/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    executeViewSearch,
    executeViewSearchOptions,
} from '../_shared/vendored/server-src/features/views/functions/index.ts'

const handler = createFunctionHandler(
    executeViewSearchOptions,
    executeViewSearch,
)

Deno.serve(handler)
