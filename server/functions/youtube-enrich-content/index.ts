/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    enrichYoutubeContent,
    enrichYoutubeContentOptions,
} from '../_shared/vendored/server-src/features/youtube/functions/enrich-youtube-content.ts'

const handler = createFunctionHandler(
    enrichYoutubeContentOptions,
    enrichYoutubeContent,
)

Deno.serve(handler)
