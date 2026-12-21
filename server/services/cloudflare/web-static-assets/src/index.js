const MARKETING_ROOT_ASSET_PATH = '/_marketing-root/'
const OAUTH_WELL_KNOWN_EDGE_ROUTER_PATHS = new Set([
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-authorization-server/api',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/api/mcp',
])

const isMarketingRootAssetPath = (pathname) =>
    pathname === '/_marketing-root' || pathname.startsWith('/_marketing-root/')

const normalizeWellKnownPath = (pathname) =>
    pathname.length > 1 && pathname.endsWith('/')
        ? pathname.slice(0, -1)
        : pathname

export default {
    fetch(request, env) {
        const url = new globalThis.URL(request.url)

        if (url.pathname === '/runtime-config.js') {
            return env.EDGE_ROUTER.fetch(request)
        }

        if (
            OAUTH_WELL_KNOWN_EDGE_ROUTER_PATHS.has(
                normalizeWellKnownPath(url.pathname),
            ) &&
            (request.method === 'GET' ||
                request.method === 'HEAD' ||
                request.method === 'OPTIONS')
        ) {
            return env.EDGE_ROUTER.fetch(request)
        }

        if (isMarketingRootAssetPath(url.pathname)) {
            return new globalThis.Response('Not found', { status: 404 })
        }

        if (
            url.pathname === '/' &&
            (request.method === 'GET' || request.method === 'HEAD')
        ) {
            url.pathname = MARKETING_ROOT_ASSET_PATH
            return env.ASSETS.fetch(new globalThis.Request(url, request))
        }

        return env.ASSETS.fetch(request)
    },
}
