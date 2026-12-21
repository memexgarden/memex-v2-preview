/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    prices,
    pricesOptions,
} from '../_shared/vendored/server-src/features/memex-services/functions/prices.ts'

const handler = createFunctionHandler(pricesOptions, prices)

Deno.serve(handler)
