/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    initializeUser,
    initializeUserOptions,
} from '../_shared/vendored/server-src/features/auth/functions/initialize-user.ts'

const handler = createFunctionHandler(initializeUserOptions, initializeUser)

Deno.serve(handler)
