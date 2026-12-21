/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    agentCreateUser,
    agentCreateUserOptions,
} from '../_shared/vendored/server-src/features/entitlements/functions/agent-create-user.ts'

const handler = createFunctionHandler(agentCreateUserOptions, agentCreateUser)

Deno.serve(handler)
