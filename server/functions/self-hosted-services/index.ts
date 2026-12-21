/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    selfHostedServices,
    selfHostedServicesOptions,
} from '../_shared/vendored/server-src/features/memex-services/functions/self-hosted-services.ts'

const handler = createFunctionHandler(
    selfHostedServicesOptions,
    selfHostedServices,
)

Deno.serve(handler)
