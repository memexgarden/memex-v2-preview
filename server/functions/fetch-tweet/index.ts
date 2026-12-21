/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    fetchTweet,
    fetchTweetOptions,
} from '../_shared/vendored/server-src/features/twitter/functions/fetch-tweet.ts'

const handler = createFunctionHandler(fetchTweetOptions, fetchTweet)

Deno.serve(handler)
