/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    setAnnotationPrivate,
    setAnnotationPrivateOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/set-annotation-private.ts'

const handler = createFunctionHandler(
    setAnnotationPrivateOptions,
    setAnnotationPrivate,
)

Deno.serve(handler)
