/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    fetchYoutubeTranscript,
    fetchYoutubeTranscriptOptions,
} from '../_shared/vendored/server-src/features/youtube/functions/fetch-transcript.ts'

const handler = createFunctionHandler(
    fetchYoutubeTranscriptOptions,
    fetchYoutubeTranscript,
)

Deno.serve(handler)
