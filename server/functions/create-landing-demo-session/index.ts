/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    createLandingDemoSession,
    createLandingDemoSessionOptions,
} from '../_shared/vendored/server-src/features/auth/functions/create-landing-demo-session.ts'

const handler = createFunctionHandler(
    createLandingDemoSessionOptions,
    createLandingDemoSession,
)

Deno.serve(handler)
