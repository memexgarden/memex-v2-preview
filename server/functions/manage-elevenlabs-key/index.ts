/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    manageElevenLabsKey,
    manageElevenLabsKeyOptions,
} from '../_shared/vendored/server-src/features/transcription/functions/manage-elevenlabs-key.ts'

const handler = createFunctionHandler(
    manageElevenLabsKeyOptions,
    manageElevenLabsKey,
)

Deno.serve(handler)
