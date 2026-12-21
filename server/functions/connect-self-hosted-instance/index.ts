/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    connectSelfHostedInstance,
    connectSelfHostedInstanceOptions,
} from '../_shared/vendored/server-src/features/memex-services/functions/connect-self-hosted-instance.ts'

const handler = createFunctionHandler(
    connectSelfHostedInstanceOptions,
    connectSelfHostedInstance,
)

Deno.serve(handler)
