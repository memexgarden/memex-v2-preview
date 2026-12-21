/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    mcpServer,
    mcpServerOptions,
} from '../_shared/vendored/server-src/features/mcp-server/functions/index.ts'

const handler = createFunctionHandler(mcpServerOptions, mcpServer)

Deno.serve(handler)
