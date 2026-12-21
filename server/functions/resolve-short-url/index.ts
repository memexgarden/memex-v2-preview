/// <reference lib="deno.ns" />
import {
    createFunctionHandler,
    type WrapperDeps,
    type WrapperOptions,
} from '../_shared/wrapper.ts'
import {
    ShortUrlResolverLogic,
    type ResolveShortUrlInput,
    type ResolveShortUrlOutput,
} from './logic.ts'

const resolveShortUrlOptions: WrapperOptions = {
    requiresAuth: true,
}

async function resolveShortUrl(
    input: ResolveShortUrlInput,
    deps: WrapperDeps,
): Promise<ResolveShortUrlOutput> {
    return new ShortUrlResolverLogic(
        deps.services.safeOutboundRequests,
    ).execute(input)
}

const handler = createFunctionHandler(resolveShortUrlOptions, resolveShortUrl)

Deno.serve(handler)
