/// <reference lib="deno.ns" />
import {
    createFunctionHandler,
    type WrapperOptions,
} from '../_shared/wrapper.ts'
import { YoutubeChannelRssError } from './errors.ts'
import { YoutubeChannelRssLogic } from './logic.ts'
import { YoutubeChannelRssService } from './services.ts'
import type {
    ResolveYoutubeChannelRssInput,
    ResolveYoutubeChannelRssOutput,
} from './types.ts'

const options: WrapperOptions = {
    requiresAuth: false,
    anonymousAccessAllowed: true,
}

const logic = new YoutubeChannelRssLogic(
    new YoutubeChannelRssService(globalThis.fetch.bind(globalThis)),
)

async function resolveYoutubeChannelRss(
    input: ResolveYoutubeChannelRssInput,
): Promise<ResolveYoutubeChannelRssOutput | Response> {
    try {
        return await logic.execute(input)
    } catch (error) {
        if (error instanceof YoutubeChannelRssError) {
            return new Response(JSON.stringify({ error: error.message }), {
                status: error.status,
                headers: { 'Content-Type': 'application/json' },
            })
        }
        throw error
    }
}

Deno.serve(createFunctionHandler(options, resolveYoutubeChannelRss))
