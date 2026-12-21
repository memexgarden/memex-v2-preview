/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    executeAction,
    executeActionOptions,
} from '../_shared/vendored/server-src/features/agent-actions/functions/execute-action.ts'

const handler = createFunctionHandler(executeActionOptions, executeAction)

Deno.serve(handler)
