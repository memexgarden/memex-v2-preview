/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    unlinkXProfile,
    unlinkXProfileOptions,
} from '../_shared/vendored/server-src/features/users/functions/unlink-x-profile.ts'

const handler = createFunctionHandler(unlinkXProfileOptions, unlinkXProfile)

Deno.serve(handler)
