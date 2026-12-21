/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    saveContentEntityFunction,
    saveContentEntityOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/save-content-entity.ts'

const handler = createFunctionHandler(
    saveContentEntityOptions,
    saveContentEntityFunction,
)

Deno.serve(handler)
