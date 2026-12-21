/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    processVoiceInputFunction,
    processVoiceInputOptions,
} from '../_shared/vendored/server-src/features/voice-input/functions/process-voice-input.ts'

const handler = createFunctionHandler(
    processVoiceInputOptions,
    processVoiceInputFunction,
)

Deno.serve(handler)
