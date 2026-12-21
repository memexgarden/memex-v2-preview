/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getSharedResource,
    getSharedResourceOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/get-shared-resource.ts'

const handler = createFunctionHandler(
    getSharedResourceOptions,
    getSharedResource,
)

Deno.serve(handler)
