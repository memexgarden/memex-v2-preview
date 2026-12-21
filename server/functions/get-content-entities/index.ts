/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getContentEntities,
    getContentEntitiesOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/get-content-entities.ts'

const handler = createFunctionHandler(
    getContentEntitiesOptions,
    getContentEntities,
)

Deno.serve(handler)
