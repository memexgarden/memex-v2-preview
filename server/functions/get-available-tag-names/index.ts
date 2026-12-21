/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getAvailableTagNames,
    getAvailableTagNamesOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/get-available-tag-names.ts'

const handler = createFunctionHandler(
    getAvailableTagNamesOptions,
    getAvailableTagNames,
)

Deno.serve(handler)
