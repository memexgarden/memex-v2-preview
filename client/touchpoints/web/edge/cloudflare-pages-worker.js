/* global MEMEX_HOSTED_APP_ASSET_PATHS */
import { CloudflareAssetsService } from './cloudflare-assets-service.js'
import { CloudflarePagesWorkerLogic } from './cloudflare-pages-worker-logic.js'

// Only the app-only build injects asset paths. The combined build owns all its assets.
const appAssetPaths =
    typeof MEMEX_HOSTED_APP_ASSET_PATHS === 'undefined'
        ? null
        : new Set(MEMEX_HOSTED_APP_ASSET_PATHS)

export default {
    async fetch(request, env) {
        const url = new URL(request.url)
        const mount = env.EXTERNAL_STATIC_PATH
        if (
            !appAssetPaths &&
            env.EXTERNAL_STATIC_APP &&
            typeof mount === 'string' &&
            /^\/[\w-]+$/.test(mount) &&
            (url.pathname === mount || url.pathname.startsWith(`${mount}/`))
        ) {
            if (request.method !== 'GET' && request.method !== 'HEAD') {
                return new Response(null, {
                    status: 405,
                    headers: { Allow: 'GET, HEAD' },
                })
            }
            // A static mount receives only the asset path and method.
            url.search = ''
            return env.EXTERNAL_STATIC_APP.fetch(
                new Request(url, { method: request.method }),
            )
        }
        return new CloudflarePagesWorkerLogic(
            new CloudflareAssetsService(env.ASSETS),
            env.MEMEX_EDGE_ROUTER,
            appAssetPaths,
            env.WEBSITE,
        ).handleRequest(request)
    },
}
