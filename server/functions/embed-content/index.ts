/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'

let handlerPromise: Promise<ReturnType<typeof createFunctionHandler>> | null =
    null

async function getHandler() {
    if (!handlerPromise) {
        handlerPromise = (async () => {
            const { indexContent, indexContentOptions } =
                await import('../_shared/vendored/server-src/features/search/logic/index-content.ts')

            // Nothing calls this alias as a user, so it has no user route.
            return createFunctionHandler(
                { ...indexContentOptions, requiresAuth: false },
                indexContent,
            )
        })()
    }

    return handlerPromise
}

Deno.serve(async (request) => {
    const handler = await getHandler()
    return handler(request)
})
