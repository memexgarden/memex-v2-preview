/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    manageXDeveloperCredentials,
    manageXDeveloperCredentialsOptions,
} from '../_shared/vendored/server-src/features/twitter/functions/manage-x-developer-credentials.ts'

const handler = createFunctionHandler(
    manageXDeveloperCredentialsOptions,
    manageXDeveloperCredentials,
)

Deno.serve(handler)
