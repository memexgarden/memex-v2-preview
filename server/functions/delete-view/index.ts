/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    deleteView,
    deleteViewOptions,
} from '../_shared/vendored/server-src/features/views/functions/index.ts'

const handler = createFunctionHandler(deleteViewOptions, deleteView)

Deno.serve(handler)
