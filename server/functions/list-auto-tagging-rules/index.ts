/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'

let handlerPromise: Promise<ReturnType<typeof createFunctionHandler>> | null =
    null

async function getHandler() {
    if (!handlerPromise) {
        handlerPromise = (async () => {
            const { listAutoTaggingRules, listAutoTaggingRulesOptions } =
                await import('../_shared/vendored/server-src/features/auto-tagging/functions/auto-tagging-rules.ts')

            return createFunctionHandler(
                listAutoTaggingRulesOptions,
                listAutoTaggingRules,
            )
        })()
    }

    return handlerPromise
}

Deno.serve(async (request) => {
    const handler = await getHandler()
    return handler(request)
})
