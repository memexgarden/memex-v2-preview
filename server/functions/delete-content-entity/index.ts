/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    deleteContentEntity,
    deleteContentEntityOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/delete-content-entity.ts'

const handler = createFunctionHandler(
    deleteContentEntityOptions,
    deleteContentEntity,
)

Deno.serve(handler)
